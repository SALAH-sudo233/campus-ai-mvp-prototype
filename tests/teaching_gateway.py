"""Opt-in, bounded gateway smoke test. Only synthetic classroom data, isolated DB.
Requires a pinned local DSH, CAMPUS_GATEWAY_URL and injected embedding/member access.
This program spends model quota. It is never run by unittest discovery.
"""
import base64
import json
import os
from pathlib import Path
import sqlite3
import tempfile

from campus_local import LocalClient, LocalStore, PlatformClient
from campus_review import review
from tests.support import DemoServer, register


def main():
    assert os.environ.get("CAMPUS_GATEWAY_URL") == "https://models.aihuanxi.ai/v1"
    assert os.environ.get("CAMPUS_EMBEDDING_API_KEY") and os.environ.get("CAMPUS_MEMBER_KEY")
    with DemoServer({"CAMPUS_EMBED_OFFLINE":"0", "CAMPUS_COURSEWORK_DEMO":"0",
                     "CAMPUS_MEMBER_KEY":"", "UNIFIED_MODELS_KEY":""}) as s, tempfile.TemporaryDirectory() as home:
        clients = []
        for n in (1,2):
            status, user = register(s, "202400111"+str(n))
            assert status == 201
            status, issued = s.post("/api/me/tokens",{"requestId":"synthetic-"+str(n)},user["token"])
            assert status == 201
            clients.append(PlatformClient(s.base,issued["token"]))
        teacher, student = clients
        t = teacher.bootstrap()["user"]
        with sqlite3.connect(s.db_path) as db:
            db.execute("INSERT INTO teacher_qualifications(org_id,user_id,status) VALUES(?,?,'active')",
                       (t["org_id"],t["user_id"]))
        admin = s.admin_token()
        c = teacher.post("course",dict(term="秋",name="合成数据实验"))
        cid = c["id"]
        student.post("join",dict(join_code=c["join_code"]))
        budget = {"course_id":cid,"amount":20000}
        assert s.post("/api/coursework/pool",{"course_id":cid,"total":20000},admin)[0] == 200
        assert s.post("/api/coursework/allocate",dict(budget,owner_ref=t["owner_ref"]),admin)[0] == 200
        teacher.post("allocate",dict(budget,owner_ref=student.bootstrap()["user"]["owner_ref"]))
        body = "栈遵循后进先出。入栈是压入元素，出栈是取出栈顶元素。".encode()
        m = teacher.post("material-upload",dict(course_id=cid,filename="stack.md",title="栈",
            content_base64=base64.b64encode(body).decode(),shared=True))
        found = student.post("search",dict(course_id=cid,query="什么是后进先出？"))
        assert found["mode"] == "hybrid" and found["hits"][0]["doc_id"] == m["doc_id"]
        identifier = teacher.post("publish",dict(course_id=cid,title="栈的应用",description="演示入栈和出栈",
            attachments=[m["doc_id"]],rubric={"text":"入栈与出栈各50分，未执行请标为需复核"}))["id"]
        lab = LocalClient(student,LocalStore(home))
        task = lab.fetch_task(cid,identifier)
        assert Path(task["attachments"][0]).read_bytes() == body
        answer = lab.run_qa(cid,"简短说明后进先出。","栈")
        assert answer["ok"] and answer["response_text"]
        assert len(teacher.post("qa-logs",{"course_id":cid})["logs"]) == 1
        guided = lab.run_assignment(cid,identifier,"提示如何设计一个测试用例，不要给代码。")
        assert guided["ok"] and guided["response_text"]
        (Path(task["workspace"])/"main.py").write_text("stack = []\nstack.append(2)\nassert stack.pop()==2\n")
        preview = lab.build_preview(cid,identifier)
        assert len(preview["package"]["files"]) == 1
        query = {"assignment_id":identifier}
        assert not teacher.post("submissions",query)["submissions"]
        received = lab.submit_assignment(cid,identifier,preview=preview)
        assert received["received"]
        graded = review(teacher,identifier,store=LocalStore(home))
        row = student.post("submissions",query)["submissions"][0]
        assert row["final_score"] is None and "suggestion_score" not in row
        teacher.post("grade",dict(attempt_id=row["attempt_id"],score=80))
        assert student.post("submissions",query)["submissions"][0]["final_score"] == 80
        student.post("reward",query)
        assert student.post("reward",query)["duplicate"]
        usage = [client.post("budget",dict(course_id=cid))["personal"]["by_kind"] for client in clients]
        assert usage[0]["teacher"] and usage[1]["qa"] and usage[1]["assignment"]
        assert all(not any(secret.encode() in path.read_bytes() for secret in (
            os.environ["CAMPUS_MEMBER_KEY"],student.token,teacher.token)) for path in Path(home).rglob("*")
            if path.is_file() and not path.is_symlink())
        print(json.dumps({"retrieval":found["mode"],"usage":usage,"suggestion":graded[0]["state"],
                          "grade":80,"reward_once":True,"credential_residue":False}))
        assert graded[0]["state"] in ("routine","review")


if __name__ == "__main__":
    main()
