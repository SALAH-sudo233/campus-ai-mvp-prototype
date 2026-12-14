"""Additional lifecycle, isolation and burst tests at the real HTTP boundary."""
import base64
import io
import json
import os
import subprocess
import sys
import types
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock, patch

from campus_review import review
from tests.coursework_load import PILOT_ORG, STUDENT_BASE, package
from tests.support import DemoServer, register


class DemoServerIsolationTests(unittest.TestCase):
    def test_host_dsns_cannot_select_either_fixture_database(self):
        inherited = {"CAMPUS_MAIN_DSN": "invalid-host-main",
                     "CAMPUS_RELAY_DSN": "invalid-host-relay",
                     "CAMPUS_TEST_PG_SOCKET": ""}
        with patch.dict(os.environ, inherited), patch(
                "tests.support.subprocess.Popen", wraps=subprocess.Popen) as spawn:
            with DemoServer() as server:
                child_env = spawn.call_args.kwargs["env"]
                self.assertEqual(child_env["CAMPUS_MAIN_DSN"], "")
                self.assertEqual(child_env["CAMPUS_RELAY_DSN"], "")
                paths = []
                for role in ("main", "relay"):
                    conn = server.connect(role=role)
                    try:
                        paths.append(conn.execute("PRAGMA database_list").fetchone()[2])
                    finally:
                        conn.close()
                self.assertEqual(paths, [server.db_path, server.relay_path])
                self.assertNotEqual(paths[0], paths[1])

    def test_parent_pg_connection_uses_fixture_dsns_explicitly(self):
        server = DemoServer()
        self.addCleanup(server.__exit__, None, None, None)
        server.dsns = ("synthetic-main", "synthetic-relay")
        server._pg_admin_dsn = "synthetic-admin"
        connect = Mock()
        with patch.dict(sys.modules, {"db_backend": types.SimpleNamespace(connect=connect)}):
            for role, path in (("main", server.db_path), ("relay", server.relay_path)):
                server.connect(role=role)
                connect.assert_called_with(path, role=role, timeout=30, dsns=server.dsns)

    def test_explicit_application_dsns_are_rejected(self):
        for variable in ("CAMPUS_MAIN_DSN", "CAMPUS_RELAY_DSN"):
            with self.subTest(variable=variable), self.assertRaises(ValueError):
                with DemoServer({variable: "synthetic-unapproved-dsn"}):
                    self.fail("unapproved DSN was accepted")

    def test_unapproved_pg_socket_is_rejected_before_connecting(self):
        server = DemoServer()
        self.addCleanup(server.__exit__, None, None, None)
        with self.assertRaises(ValueError):
            server._create_pg_databases("/tmp/unapproved-campus-cluster")
        self.assertEqual(server._pg_databases, [])


class TeachingHTTP(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = DemoServer({"CAMPUS_COURSEWORK_DEMO":"0", "CAMPUS_EMBED_OFFLINE":"1"})
        cls.server.__enter__()
        cls.addClassCleanup(cls.server.__exit__, None, None, None)
        cls.tokens = {"admin":cls.server.admin_token()}
        cls.people = {}
        for n, who in enumerate(("ops","teacher","partner","student","other","applicant")):
            identity = str(STUDENT_BASE + n)
            status, data = register(cls.server, identity)
            if status != 201:
                raise RuntimeError("test account setup failed")
            cls.tokens[who] = data["token"]
            with cls.server.connect(role="main") as db:
                person = db.execute("""SELECT s.owner_ref,s.user_id,m.student_id FROM students s
                    JOIN org_memberships m ON m.user_id=s.user_id WHERE s.identity=?""", (identity,)).fetchone()
                cls.people[who] = dict(person)
        status, _ = cls.server.patch("/api/orgs/%s/members/%s" % (PILOT_ORG,cls.people["ops"]["user_id"]),
                                     {"role":"org_operator"}, cls.tokens["admin"])
        if status != 200:
            raise RuntimeError("operator setup failed")
        status, _ = cls.server.post("/api/coursework/qualify", {
            "user_ids":[cls.people[k]["user_id"] for k in ("teacher","partner")], "status":"active"},
            cls.tokens["ops"])
        if status != 200:
            raise RuntimeError("teacher setup failed")

    def call(self, who, action, code=200, **body):
        status, data = self.server.post("/api/coursework/"+action, body, self.tokens[who])
        self.assertEqual(status, code, (who,action,status,data.get("error")))
        return data

    def course(self, **extra):
        return self.call("teacher", "course", name="编译原理", term="秋", **extra)

    def publish(self, cid, **fields):
        return self.call("teacher", "publish", course_id=cid, title="扫描器", description="词法分析",
                         rubric={"text":"检查边界"}, **fields)["id"]

    def burst(self, fn):
        n = int(os.environ.get("TEACHING_BURST","12"))
        with ThreadPoolExecutor(max_workers=n) as pool:
            return list(pool.map(fn, range(n)))

    def test_qualification_and_current_authorization(self):
        uid = self.people["applicant"]["user_id"]
        self.call("student","directory",403)
        self.call("ops","qualify",403,user_ids=[self.people["ops"]["user_id"]],status="active")
        self.call("ops","qualify",403,user_ids=[uid,"non-member"],status="active")
        self.assertIsNone(self.call("applicant","bootstrap")["user"]["qualification"])
        self.call("applicant","teacher-apply")
        self.call("ops","qualify",user_ids=[uid],status="denied")
        self.call("ops","qualify",409,user_ids=[uid],status="denied")
        self.burst(lambda i: self.call("applicant","teacher-apply") if i%2 else
                   self.call("ops","qualify",user_ids=[uid],status="active"))
        self.assertEqual(self.call("applicant","bootstrap")["user"]["qualification"],"active")
        cid = self.course()["id"]
        self.call("applicant","roster",403,course_id=cid)
        self.call("ops","roster",403,course_id=cid)
        self.call("admin","roster",403,course_id=cid)
        self.call("teacher","add-teacher",course_id=cid,user_ids=[uid,self.people["partner"]["user_id"]])
        self.assertEqual(len(self.call("applicant","roster",course_id=cid)["teachers"]),3)
        self.call("ops","qualify",user_ids=[uid],status="disabled")
        self.call("applicant","roster",403,course_id=cid)
        self.call("partner","remove-teacher",course_id=cid,user_id=uid)
        self.call("ops","qualify",user_ids=[uid],status="active")
        self.call("applicant","roster",403,course_id=cid)
        self.assertTrue(all(m["status"]=="active" and "student_id" not in m
                            for m in self.call("partner","directory")["members"]))

    def test_membership_draft_reuse_and_idempotence(self):
        made = self.burst(lambda i:self.course(request_id="make-once"))
        self.assertEqual(len({x["id"] for x in made}),1)
        cid = made[0]["id"]
        self.call("teacher","course",409,request_id="make-once",name="不同内容",term="秋")
        sid = self.people["student"]["student_id"]
        self.assertTrue(sid)
        self.call("teacher","enrol",400,course_id=cid,student_ids=[sid,"missing"])
        self.assertFalse(self.call("teacher","roster",course_id=cid)["students"])
        joined = self.burst(lambda i:self.call("teacher","enrol",course_id=cid,student_ids=[sid])
                            if i%2 else self.call("student","join",join_code=made[0]["join_code"]))
        self.assertEqual(sum(x["added"] for x in joined),1)
        aid = self.publish(cid,state="draft")
        self.call("student","submissions",404,assignment_id=aid)
        self.assertEqual(self.publish(cid,state="published",assignment_id=aid),aid)
        self.call("teacher","remove-student",course_id=cid,owner_ref=self.people["student"]["owner_ref"])
        self.call("student","submissions",403,assignment_id=aid)
        self.call("teacher","archive",course_id=cid)
        copy_id = self.course(source_course_id=cid)["id"]
        self.assertEqual(self.call("teacher","roster",course_id=copy_id)["students"],[])
        items = [a for a in self.call("teacher","bootstrap")["assignments"] if a["course_id"]==copy_id]
        self.assertEqual([a["state"] for a in items],["draft"])
        self.assertNotEqual(items[0]["id"],aid)

    def test_material_visibility_and_locked_versions(self):
        c = self.course()
        cid = c["id"]
        for who in ("student","other"):
            self.call(who,"join",join_code=c["join_code"])
        def upload(text, **extra):
            return self.call("teacher","material-upload",course_id=cid,filename="notes.md",title="讲义",
                content_base64=base64.b64encode(text.encode()).decode(),**extra)["doc_id"]
        hidden = upload("secretteacher")
        shared = upload("oldtext", shared=True)
        aid = self.publish(cid,targets=[self.people["student"]["owner_ref"]],attachments=[shared])
        new = upload("newtext", shared=True, previous_id=shared)
        self.assertNotIn("rubric", next(a for a in self.call("student","bootstrap")["assignments"] if a["id"]==aid))
        self.call("other","material-download",404,course_id=cid,doc_id=shared,assignment_id=aid)
        self.call("student","material-download",404,course_id=cid,doc_id=hidden)
        def access(i):
            result = self.call("student","material-download",course_id=cid,doc_id=shared,assignment_id=aid)
            self.assertEqual(base64.b64decode(result["content_base64"]), b"oldtext")
            hits = self.call("student","search",course_id=cid,query="newtext")
            self.assertEqual([x["doc_id"] for x in hits["hits"]],[new])
            self.assertEqual(hits["mode"],"keyword-only")
            self.assertEqual(self.call("student","search",course_id=cid,query="secretteacher")["hits"],[])
        self.burst(access)
        self.assertTrue(self.call("teacher","search",course_id=cid,query="secretteacher")["hits"])
        self.call("teacher","material-share",course_id=cid,doc_ids=[new],shared=False)
        self.burst(lambda i:self.call("student","material-download",404,course_id=cid,doc_id=shared,assignment_id=aid))
        self.call("teacher","material-share",course_id=cid,doc_ids=[new],shared=True)
        copy = self.course(source_course_id=cid)["id"]
        self.call("teacher","material-withdraw",course_id=cid,doc_ids=[new])
        self.call("teacher","material-share",409,course_id=cid,doc_ids=[new],shared=True)
        self.assertTrue(self.call("teacher","search",course_id=copy,query="newtext")["hits"])
        self.assertFalse(self.call("student","materials",course_id=cid)["materials"])

    def test_teacher_pool_and_assistant(self):
        c = self.course()
        cid = c["id"]
        self.call("student","join",join_code=c["join_code"])
        ref = self.people["teacher"]["owner_ref"]
        self.call("admin","pool",course_id=cid,total=1000)
        self.call("admin","allocate",course_id=cid,amount=500,owner_ref=ref)
        self.call("teacher","preflight",course_id=cid,kind="teacher")
        self.call("teacher","usage",course_id=cid,kind="teacher",input_tokens=300,output_tokens=200,request_id="round")
        view = self.call("teacher","budget",course_id=cid)
        self.assertEqual(view["class"]["used"],0)
        self.assertEqual(view["personal"]["remaining"],0)
        self.call("teacher","preflight",409,course_id=cid,kind="teacher")
        self.call("admin","allocate",409,course_id=cid,amount=700,owner_ref=ref,previous_amount=400)
        self.call("admin","allocate",course_id=cid,amount=700,owner_ref=ref,previous_amount=500)
        aid = self.publish(cid)
        body = dict(assignment_id=aid,request_id="first",package=package(1,1,"ok"))
        self.call("student","submit",**body)
        test = self
        class Teacher:
            def bootstrap(self):
                return test.call("teacher","bootstrap")
            def post(self,action,body):
                return test.call("teacher",action,**body)
        class SimulatedDSH:
            def __init__(self,platform,store):
                pass
            def run_teacher(self,course_id,message,*,review):
                test.assertTrue(review)
                test.assertIn("检查边界",message)
                return dict(ok=True,response_text=json.dumps(result))
        for result, expected in [({}, "failed"),({"state":"review","score":42,"feedback":"需核对"},"review"),
                                ({"state":"routine","score":0,"feedback":"未完成"},"routine")]:
            self.assertEqual(review(Teacher(),aid,client_factory=SimulatedDSH)[0]["state"],expected)
            row = self.call("student","submissions",assignment_id=aid)["submissions"][0]
            self.assertIsNone(row["final_score"])
            self.assertNotIn("suggestion_score",row)
        self.call("teacher","grade-batch",assignment_id=aid)
        self.assertFalse(review(Teacher(),aid,client_factory=SimulatedDSH))
        row = self.call("student","submissions",assignment_id=aid)["submissions"][0]
        self.assertEqual(row["final_score"],0)
        self.assertNotIn("grade_feedback",row)

    def test_package_limits_and_legacy_entry(self):
        self.assertEqual(self.server.post("/api/assignment/bundle",{},self.tokens["student"])[0],410)
        status, blob = self.server.get("/coursework/client.zip")
        self.assertEqual(status,200)
        with zipfile.ZipFile(io.BytesIO(blob)) as archive:
            self.assertTrue(all(p.endswith(".py") for p in archive.namelist()))
            self.assertIn("campus_local.py",archive.namelist())
        c = self.course()
        self.call("student","join",join_code=c["join_code"])
        aid = self.publish(c["id"])
        def invalid(i):
            value = package(i,1,"edge")
            if i%3==0:
                value["events"] = []
            elif i%3==1:
                value["files"] = [dict(value["files"][0],name=str(n)) for n in range(21)]
            else:
                value["files"][0]["content_base64"] = base64.b64encode(os.urandom(1024*1024+1)).decode()
            self.call("student","submit",413 if i%3==2 else 400,assignment_id=aid,request_id=str(i),package=value)
        self.burst(invalid)
        self.assertFalse(self.call("teacher","submissions",assignment_id=aid)["submissions"])
        value = package(1,1,"edge")
        value["files"] = [dict(name=str(n),content_base64=base64.b64encode(b"x"*1024*1024).decode())
                          for n in range(20)]
        self.assertTrue(self.call("student","submit",assignment_id=aid,request_id="max",package=value)["received"])
