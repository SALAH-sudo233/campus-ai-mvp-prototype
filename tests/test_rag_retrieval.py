"""RAG 检索质量回归：用真实课件语料 + retrieval-testset.json 验证召回与超纲拒答。

语料在 eval-courseware/courseware/（18 份课件 + 30 用例，6 超纲）。
不依赖网络/DSH，只测 rag_service 的切块+嵌入+混合检索+阈值。
"""
import json
import os
import sqlite3
import unittest
from unittest import mock
from pathlib import Path

import migrate
import rag_service

CW = Path(os.environ.get(
    "CAMPUS_COURSEWARE_DIR",
    "/opt/codex-tasks/controller/campus-harness-eval-20261208/eval-courseware/courseware"))


@unittest.skipUnless(CW.is_dir(), "courseware corpus not present")
class RagRetrievalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # CI 稳定性：强制本地伪嵌入 + 对应阈值，不依赖网络/网关配额。
        # 真实网关 embedding 的质量另有活体评测证据（STATE/task-closedloop.md）。
        import rag_service as _r
        cls._off = mock.patch.object(_r, "EMBED_OFFLINE", True); cls._off.start()
        cls._th = mock.patch.object(_r, "MIN_SCORE", 0.15); cls._th.start()
        cls.conn = sqlite3.connect(":memory:")
        migrate.migrate_rag(cls.conn)
        for course_dir in sorted(p for p in CW.iterdir() if p.is_dir()):
            scope = "course:" + course_dir.name
            for md in sorted(course_dir.glob("*.md")):
                content = md.read_text(encoding="utf-8")
                title = next((l.lstrip("# ").strip() for l in content.splitlines()
                              if l.startswith("# ")), md.stem)
                rag_service.ingest(cls.conn, scope, title,
                                   "courseware/%s/%s" % (course_dir.name, md.name),
                                   content, "teacher")
        cls.cases = json.load(open(CW / "retrieval-testset.json"))["cases"]

    @classmethod
    def tearDownClass(cls):
        cls._off.stop(); cls._th.stop()

    def test_recall_for_in_scope_queries(self):
        misses = []
        for c in self.cases:
            if not c["should_hit"]:
                continue
            hits = rag_service.search(self.conn, c["query"], scope=c["scope"], top_k=3)
            if not hits:
                misses.append(c["query"])
        self.assertEqual(misses, [], "命中查询应召回: %s" % misses)

    def test_refusal_for_out_of_scope_queries(self):
        leaks = []
        for c in self.cases:
            if c["should_hit"]:
                continue
            hits = rag_service.search(self.conn, c["query"], scope=c["scope"], top_k=3)
            if hits:
                leaks.append((c["query"], hits[0]["score"]))
        self.assertEqual(leaks, [], "超纲查询应拒答: %s" % leaks)

    def test_keyword_coverage_mostly_present(self):
        covered = total = 0
        for c in self.cases:
            if not c["should_hit"] or not c.get("expect_keywords"):
                continue
            total += 1
            hits = rag_service.search(self.conn, c["query"], scope=c["scope"], top_k=3)
            alltext = " ".join(h["text"] for h in hits)
            if all(k in alltext for k in c["expect_keywords"]):
                covered += 1
        self.assertGreaterEqual(covered / (total or 1), 0.85,
                                "关键词覆盖率应 >= 85%% (%d/%d)" % (covered, total))


if __name__ == "__main__":
    unittest.main()
