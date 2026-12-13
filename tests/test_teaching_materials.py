"""Temporary SQLite tests; embedding/network and all originals are test doubles."""
import base64
import io
import concurrent.futures
import threading
import json
import sqlite3
import tempfile
import unittest
from unittest import mock

import numpy as np

import migrate
import rag_service
import teaching_core as core
import teaching_materials as materials


class MaterialsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.conn = sqlite3.connect(self.tmp.name + "/materials.sqlite")
        self.conn.row_factory = sqlite3.Row
        self.addCleanup(self.conn.close)
        migrate.migrate_rag(self.conn)
        migrate.migrate_courses(self.conn)
        migrate.migrate_assignments(self.conn)
        core.migrate(self.conn)
        materials.migrate(self.conn)
        materials.migrate(self.conn)
        for sql in (
            "CREATE TABLE users(id TEXT PRIMARY KEY, disabled_at INTEGER)",
            "CREATE TABLE org_memberships(org_id TEXT,user_id TEXT,role TEXT,admission_status TEXT,left_at INTEGER)",
            "CREATE TABLE organizations(id TEXT PRIMARY KEY,status TEXT)",
        ):
            self.conn.execute(sql)
        self.conn.execute("INSERT INTO organizations VALUES ('org','active')")
        self.t = self.person("teacher")
        self.t2 = self.person("second")
        self.s = self.person("student")
        self.out = self.person("outsider")
        for cid in ("one", "two"):
            self.conn.execute("INSERT INTO courses(id,org_id,code,join_code,name,teacher_id,created_at,teaching) VALUES (?,'org',?,?,?,'teacher',1,1)",
                              (cid, cid, cid, cid))
            self.conn.execute("INSERT INTO course_teachers VALUES (?,'teacher')", (cid,))
        self.conn.execute("INSERT INTO course_teachers VALUES ('one','second')")
        for user in ("teacher", "second"):
            self.conn.execute("INSERT INTO teacher_qualifications(org_id,user_id,status) VALUES ('org',?,'active')", (user,))
        self.conn.execute("INSERT INTO course_members VALUES ('m','one','student','',1)")
        self.conn.commit()
        self.embed = mock.patch.object(rag_service, "embedding_result", return_value=(None, "keyword-only"))
        self.embed.start()
        self.addCleanup(self.embed.stop)
        self.network = mock.patch.object(rag_service, "_request_embedding", side_effect=AssertionError("network prohibited"))
        self.network.start()
        self.addCleanup(self.network.stop)

    def person(self, user):
        self.conn.execute("INSERT INTO users VALUES (?,NULL)", (user,))
        self.conn.execute("INSERT INTO org_memberships VALUES ('org',?,'org_member','active',NULL)", (user,))
        return dict(user_id=user, org_id="org", owner_ref=user, role="org_member")

    def run_action(self, action, p=None, **data):
        data.setdefault("course_id", "one")
        p = p or self.t
        prepared = materials.prepare(self.conn, p, action, data)
        try:
            self.conn.execute("BEGIN IMMEDIATE")
            result = materials.handle(self.conn, p, action, data, prepared)
            self.conn.commit()
            return result
        except Exception:
            self.conn.rollback()
            raise

    def upload(self, content="malloc memory example", **extra):
        data = dict(title="Lecture", filename="lecture.md", content_base64=base64.b64encode(content.encode()).decode())
        data.update(extra)
        return self.run_action("material-upload", **data)["doc_id"]

    def test_default_private_shared_search_and_revocation(self):
        private = self.upload("teacheronly reference answer")
        shared = self.upload("malloc memory example", shared=True)
        self.assertEqual([r["id"] for r in self.run_action("materials", self.s)["materials"]], [shared])
        self.assertEqual(self.run_action("search", self.s, query="teacheronly")["hits"], [])
        self.assertEqual(self.run_action("search", query="teacheronly")["hits"][0]["doc_id"], private)
        self.assertEqual(self.run_action("search", self.s, query="malloc")["hits"][0]["doc_id"], shared)
        with self.assertRaises(core.Problem):
            self.run_action("material-download", self.s, doc_id=private)
        self.run_action("material-share", doc_ids=[shared], shared=False)
        self.assertEqual(self.run_action("search", self.s, query="malloc")["hits"], [])
        with self.assertRaises(core.Problem):
            self.run_action("material-download", self.s, doc_id=shared)

    def assignment(self, doc_id, selected=False):
        self.conn.execute("INSERT INTO assignments(id,org_id,title,created_by,created_at,course_id,state,audience,attachments) VALUES ('a','org','A','teacher',1,'one','published',?,?)",
                          ("selected" if selected else "all", json.dumps([doc_id])))
        self.conn.commit()

    def test_pinned_old_version_and_selected_assignment(self):
        old = self.upload(shared=True)
        self.assignment(old, selected=True)
        new = self.upload("new-version example", shared=True, previous_id=old)
        self.assertNotEqual(old, new)
        with self.assertRaises(core.Problem):
            self.run_action("material-download", self.s, doc_id=old)
        with self.assertRaises(core.Problem):
            self.run_action("material-download", self.s, doc_id=old, assignment_id="a")
        self.conn.execute("INSERT INTO assignment_targets VALUES ('a','student')")
        self.conn.commit()
        download = self.run_action("material-download", self.s, doc_id=old, assignment_id="a")
        self.assertEqual(base64.b64decode(download["content_base64"]), b"malloc memory example")
        self.assertEqual(self.run_action("search", self.s, query="malloc")["hits"], [])
        self.run_action("material-share", doc_ids=[new], shared=False)
        with self.assertRaises(core.Problem):
            self.run_action("material-download", self.s, doc_id=old, assignment_id="a")

    def test_attachments_and_atomic_batch_cross_course(self):
        shared = self.upload(shared=True)
        private = self.upload("private reference")
        self.assertEqual(materials.validate_attachments(self.conn, "one", [shared]), [shared])
        for cid, ids in (("one", [private]), ("two", [shared])):
            with self.assertRaises(core.Problem):
                materials.validate_attachments(self.conn, cid, ids)
        with self.assertRaises(core.Problem):
            self.run_action("material-share", doc_ids=[shared, "missing"], shared=False)
        self.assertTrue(self.run_action("materials", self.s)["materials"][0]["shared"])
        self.run_action("material-withdraw", doc_ids=[shared])
        with self.assertRaises(core.Problem):
            materials.validate_attachments(self.conn, "one", [shared])
        with self.assertRaises(core.Problem):
            self.run_action("material-download", self.s, doc_id=shared)

    def test_teacher_parity_loss_of_grant_and_archived_read_only(self):
        doc = self.upload(shared=True)
        self.run_action("material-share", self.t2, doc_ids=[doc], shared=False)
        self.conn.execute("DELETE FROM course_teachers WHERE user_id='second'")
        self.conn.commit()
        with self.assertRaises(core.Problem):
            self.run_action("materials", self.t2)
        with self.assertRaises(core.Problem):
            self.run_action("materials", self.out)
        self.conn.execute("UPDATE courses SET archived=1 WHERE id='one'")
        self.conn.commit()
        self.run_action("materials")
        with self.assertRaises(core.Problem):
            self.run_action("material-share", doc_ids=[doc], shared=True)

    def test_prepared_permission_recheck_and_no_forgery(self):
        doc = self.upload(shared=True)
        data = dict(course_id="one", query="malloc")
        prepared = materials.prepare(self.conn, self.s, "search", data)
        self.run_action("material-share", doc_ids=[doc], shared=False)
        self.assertEqual(materials.handle(self.conn, self.s, "search", data, prepared)["hits"], [])
        with self.assertRaises(core.Problem):
            materials.handle(self.conn, self.s, "search", data, {"vector": [], "model": "x"})
        self.conn.execute("DELETE FROM course_members WHERE owner_ref='student'")
        with self.assertRaises(core.Problem):
            materials.handle(self.conn, self.s, "search", data, prepared)

    def test_upload_replay_and_stale_parent(self):
        old = self.upload(shared=True)
        self.assertEqual(old, self.upload(shared=True))
        new = self.upload("new version", shared=True, previous_id=old)
        self.assertEqual(new, self.upload("new version", shared=True, previous_id=old))
        with self.assertRaises(core.Problem):
            self.upload("concurrent stale version", shared=True, previous_id=old)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM rag_documents WHERE is_current=1").fetchone()[0], 1)

    def test_request_id_conflict_and_concurrent_updates(self):
        old = self.upload(shared=True, request_id="upload-one")
        self.assertEqual(old, self.upload(shared=True, request_id="upload-one"))
        with self.assertRaises(core.Problem):
            self.upload("different", shared=True, request_id="upload-one")
        barrier = threading.Barrier(2)
        def update(content):
            conn = sqlite3.connect(self.tmp.name + "/materials.sqlite", timeout=3)
            conn.row_factory = sqlite3.Row
            data = dict(course_id="one", title="new", filename="new.md", shared=True,
                        content_base64=base64.b64encode(content.encode()).decode(), previous_id=old)
            try:
                prepared = materials.prepare(conn, self.t, "material-upload", data)
                barrier.wait(timeout=3)
                conn.execute("BEGIN IMMEDIATE")
                result = materials.handle(conn, self.t, "material-upload", data, prepared)
                conn.commit()
                return result["doc_id"]
            except core.Problem as exc:
                conn.rollback()
                return exc.status
            finally:
                conn.close()
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(update, ["version A", "version B"]))
        self.assertEqual(outcomes.count(409), 1)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM rag_documents WHERE is_current=1").fetchone()[0], 1)

    def test_copy_independent_no_members_or_records(self):
        doc = self.upload(shared=True)
        self.conn.execute("BEGIN IMMEDIATE")
        mapping = materials.copy_materials(self.conn, "one", "two", self.t)
        self.conn.commit()
        self.assertEqual(mapping, materials.copy_materials(self.conn, "one", "two", self.t))
        self.run_action("material-share", doc_ids=[doc], shared=False)
        copied = self.run_action("materials", course_id="two")["materials"]
        self.assertTrue(copied[0]["shared"])
        self.assertEqual(copied[0]["id"], mapping[doc])
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM course_members WHERE course_id='two'").fetchone()[0], 0)
        self.conn.rollback()

    def test_pdf_pptx_docx_anchors_and_exact_original(self):
        import fitz
        from docx import Document
        from pptx import Presentation
        pdf = fitz.open()
        for text in ("first page malloc", "second page realloc"):
            page = pdf.new_page()
            page.insert_text((40, 40), text)
        pdf_bytes = pdf.tobytes()
        pdf.close()
        docx = Document()
        docx.add_heading("Chapter memory", level=1)
        docx.add_paragraph("malloc reference")
        buf = io.BytesIO()
        docx.save(buf)
        ppt = Presentation()
        slide = ppt.slides.add_slide(ppt.slide_layouts[1])
        slide.shapes.title.text = "Slide memory"
        slide.placeholders[1].text = "malloc slide"
        slides = io.BytesIO()
        ppt.save(slides)
        for name, raw, page, section in (("x.pdf", pdf_bytes, 2, ""), ("x.docx", buf.getvalue(), None, "Chapter memory"), ("x.pptx", slides.getvalue(), 1, "Slide memory")):
            doc = self.run_action("material-upload", title=name, filename=name, content_base64=base64.b64encode(raw).decode(), shared=True)["doc_id"]
            chunks = self.conn.execute("SELECT * FROM rag_chunks WHERE doc_id=? ORDER BY chunk_index", (doc,)).fetchall()
            self.assertEqual(chunks[-1]["page_number"], page)
            self.assertEqual(chunks[0]["section"], section)
            result = self.run_action("material-download", self.s, doc_id=doc)
            self.assertEqual(base64.b64decode(result["content_base64"]), raw)

    def test_legacy_consumers_cannot_export_formal_materials(self):
        self.upload("teacheronly reference")
        self.assertEqual(rag_service.export_index(self.conn, None)["chunks"], [])
        self.assertEqual(rag_service.search(self.conn, "teacheronly"), [])

    def test_invalid_inputs_and_migration_preserves_legacy(self):
        self.conn.execute("INSERT INTO rag_documents(id,scope,title,source_path,content_sha256,uploaded_by,created_at) VALUES ('legacy','global','L','old','sha','t',1)")
        materials.migrate(self.conn)
        self.assertIsNone(self.conn.execute("SELECT course_id FROM rag_documents WHERE id='legacy'").fetchone()[0])
        self.conn.commit()
        for fields in (dict(content_base64="!"), dict(filename="../secret.txt"), dict(shared="true"), dict(filename="x.exe")):
            with self.assertRaises(core.Problem):
                self.upload(**fields)


class EmbeddingSafetyTests(unittest.TestCase):
    def test_formal_no_developer_key_and_keyword_fallback(self):
        with mock.patch.dict("os.environ", {}, clear=True), mock.patch.object(rag_service, "_gateway_embed", side_effect=AssertionError("legacy credential read")):
            vector, model = rag_service.embedding_result("malloc", formal=True)
        self.assertIsNone(vector)
        self.assertEqual(model, "keyword-only")
        with mock.patch.object(rag_service, "EMBED_OFFLINE", False), mock.patch.object(rag_service, "_gateway_embed", return_value=None):
            vector, model = rag_service.embedding_result("malloc")
        self.assertEqual(vector.size, 256)
        self.assertEqual(model, "local-hash-dev")

    def test_legacy_database_and_local_index_mixed_dimension_roundtrip(self):
        conn = sqlite3.connect(":memory:")
        self.addCleanup(conn.close)
        migrate.migrate_rag(conn)
        with mock.patch.object(rag_service, "EMBED_OFFLINE", True):
            rag_service.ingest(conn, "demo", "Old", "old.md", "malloc memory", "demo-teacher")
        with mock.patch.object(rag_service, "EMBED_OFFLINE", False), mock.patch.object(
                rag_service, "_gateway_embed", return_value=np.ones(1024, dtype=np.float32) / 32):
            rag_service.ingest(conn, "demo", "New", "new.md", "malloc new memory", "demo-teacher")
            hits = rag_service.search(conn, "malloc", "demo")
            index = rag_service.export_index(conn, "demo")
            local_hits = rag_service.search_index(index, "malloc")
        self.assertEqual(len(hits), 2)
        self.assertEqual(len(local_hits), 2)
        self.assertEqual(index["dim"], 0)
        self.assertEqual({c["embedding_dim"] for c in index["chunks"]}, {256, 1024})
        self.assertEqual({h["doc_id"] for h in hits}, {h["doc_id"] for h in local_hits})

    def test_mixed_dimensions_and_mislabeled_vectors(self):
        chunks = []
        for i, (dim, model) in enumerate(((256, "local-hash-dev"), (1024, "gateway"), (256, "gateway"), (0, "keyword-only"))):
            chunks.append(dict(chunk_id=str(i), doc_id=str(i), text="malloc memory", embedding=np.ones(dim, dtype=np.float32).tobytes(), embedding_dim=dim, embedding_model=model))
        for vector, model in ((np.ones(1024, dtype=np.float32) / 32, "gateway"), (None, "keyword-only")):
            hits = rag_service.rank_chunks(chunks, "malloc", vector, model, 10)
            self.assertEqual(len(hits), 4)
            self.assertEqual(next(h for h in hits if h["doc_id"] == "2")["cosine"], 0)
            self.assertTrue(all("embedding" not in h for h in hits))


if __name__ == "__main__":
    unittest.main()
