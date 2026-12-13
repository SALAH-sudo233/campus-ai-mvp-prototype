"""Class roster, teaching qualification and the lifecycle of assignment definitions."""
import json
import secrets

import authz
from teaching_core import (Problem, is_teacher, need_text, new_id, now, qualified,
                           require_assignment, require_course)


def _ids(data, key, allow_empty=False):
    values = data.get(key)
    if (not isinstance(values, list) or len(values) > 2000 or (not values and not allow_empty)
            or any(not isinstance(v, str) or not v.strip() or len(v) > 200 for v in values)):
        raise Problem(400, "名单或附件格式不正确")
    return list(dict.fromkeys(values))


def _qualify(conn, p, action, data):
    org = p["org_id"]
    if action == "teacher-apply":
        if p["role"] not in ("org_member", "org_operator", "org_admin"):
            raise Problem(403, "当前身份不能申请")
        targets, status = [p["user_id"]], "pending"
    else:
        if p["role"] not in ("org_operator", "org_admin"):
            raise Problem(403, "仅学校运营人员可以办理教师资格")
        targets = _ids(data, "user_ids")
        status = need_text(data, "status")
        if status not in ("active", "denied", "disabled"):
            raise Problem(400, "教师资格状态无效")
        if p["user_id"] in targets:
            raise Problem(403, "不能为自己审批")
    for uid in targets:
        if not conn.execute("""SELECT 1 FROM org_memberships m JOIN users u ON u.id=m.user_id
                WHERE m.org_id=? AND m.user_id=? AND m.role IN ('org_member','org_admin','org_operator')
                AND m.left_at IS NULL AND m.admission_status='active' AND u.disabled_at IS NULL""",
                (org, uid)).fetchone():
            raise Problem(403, "名单中存在非本校有效成员")
        row = conn.execute("SELECT status FROM teacher_qualifications WHERE org_id=? AND user_id=?",
                           (org, uid)).fetchone()
        if status == "pending" and row and row[0] in ("pending", "active"):
            return {"status": row[0]}
        if status == "denied" and (not row or row[0] != "pending"):
            raise Problem(409, "申请已处理")
        conn.execute("""INSERT INTO teacher_qualifications(org_id,user_id,status,actor_id,updated_at)
            VALUES(?,?,?,?,?) ON CONFLICT(org_id,user_id) DO UPDATE SET
            status=excluded.status,actor_id=excluded.actor_id,updated_at=excluded.updated_at""",
                     (org, uid, status, p["user_id"], now()))
    return {"status": status, "count": len(targets)}


def _join_code(conn):
    while True:
        code = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(6))
        if not conn.execute("SELECT 1 FROM courses WHERE join_code=?", (code,)).fetchone():
            return code


def _create(conn, p, data):
    if not qualified(conn, p["org_id"], p["user_id"]):
        raise Problem(403, "尚未取得本校教师资格")
    name, term = need_text(data, "name"), need_text(data, "term", 60)
    cid, code = new_id("c-"), _join_code(conn)
    conn.execute("""INSERT INTO courses (id,org_id,code,join_code,name,term,kb_scope,teacher_id,created_at,teaching)
        VALUES(?,?,?,?,?,?,?,?,?,1)""", (cid, p["org_id"], need_text(data, "code", 64) if data.get("code") else code,
                                     code, name, term, "course:" + cid, p["user_id"], now()))
    conn.execute("INSERT INTO course_teachers VALUES(?,?)", (cid, p["user_id"]))
    if data.get("source_course_id"):
        from teaching_materials import copy_materials
        source = need_text(data, "source_course_id")
        require_course(conn, p, source, "teacher")
        mapping = copy_materials(conn, source, cid, p)
        for a in conn.execute("SELECT * FROM assignments WHERE course_id=? AND state!='deleted'", (source,)):
            copied = [mapping[k] for k in json.loads(a["attachments"]) if k in mapping]
            conn.execute("""INSERT INTO assignments (id,course_id,org_id,title,description,rubric_config,
                attachments,created_by,created_at,state) VALUES(?,?,?,?,?,?,?,?,?,'draft')""",
                (new_id("a-"), cid, p["org_id"], a["title"], a["description"], a["rubric_config"],
                 json.dumps(copied), p["user_id"], now()))
    return {"id": cid, "join_code": code, "name": name, "term": term, "kb_scope": "course:" + cid}


def _enrol(conn, c, refs):
    added = 0
    for ref in refs:
        if not conn.execute("""SELECT 1 FROM students s JOIN users u ON u.id=s.user_id
            JOIN org_memberships m ON m.user_id=s.user_id AND m.org_id=s.org_id
            WHERE s.owner_ref=? AND s.org_id=? AND m.role='org_member' AND u.disabled_at IS NULL
            AND m.admission_status='active' AND m.left_at IS NULL
            AND NOT EXISTS(SELECT 1 FROM course_teachers WHERE course_id=? AND user_id=s.user_id)""",
                            (ref, c["org_id"], c["id"])).fetchone():
            raise Problem(403, "仅能添加本校有效学生，且不能同时在本班任课")
        added += conn.execute("""INSERT INTO course_members(id,course_id,owner_ref,joined_at)
            VALUES(?,?,?,?) ON CONFLICT(course_id,owner_ref) DO NOTHING""",
                              (new_id("m-"), c["id"], ref, now())).rowcount
    return {"course_id": c["id"], "added": added, "name": c["name"]}


def _membership(conn, p, action, data):
    cid = need_text(data, "course_id")
    c = require_course(conn, p, cid, "teacher", write=action != "roster")
    if action == "archive":
        conn.execute("UPDATE courses SET archived=1, join_open=0 WHERE id=?", (cid,))
    elif action == "join-code":
        mode = need_text(data, "mode")
        if mode not in ("close", "open", "reset"):
            raise Problem(400, "班级码操作无效")
        code = _join_code(conn) if mode == "reset" else c["join_code"]
        conn.execute("UPDATE courses SET join_code=?,join_open=? WHERE id=?", (code, int(mode != "close"), cid))
        return {"join_code": code, "join_open": mode != "close"}
    elif action == "roster":
        members = conn.execute("""SELECT cm.owner_ref,s.user_id,u.display_name,m.student_id
            FROM course_members cm JOIN students s ON s.owner_ref=cm.owner_ref
            JOIN users u ON s.user_id=u.id JOIN org_memberships m ON m.user_id=u.id AND m.org_id=?
            WHERE cm.course_id=? ORDER BY cm.joined_at,cm.owner_ref""", (c["org_id"], cid))
        teachers = conn.execute("""SELECT t.user_id,u.display_name FROM course_teachers t
            JOIN users u ON u.id=t.user_id WHERE t.course_id=?""", (cid,))
        return {"students": list(map(dict, members)), "teachers": list(map(dict, teachers))}
    elif action == "enrol":
        if "student_ids" in data:
            refs = []
            for sid in _ids(data, "student_ids"):
                matches = conn.execute("""SELECT s.owner_ref FROM org_memberships m
                    JOIN students s ON s.user_id=m.user_id AND s.org_id=m.org_id
                    WHERE m.org_id=? AND m.student_id=? AND m.left_at IS NULL""",
                    (c["org_id"], sid)).fetchall()
                if len(matches) != 1:
                    raise Problem(400, "名单中有无法唯一匹配的本校学号，请核对后重新导入")
                refs.append(matches[0][0])
            return _enrol(conn, c, refs)
        return _enrol(conn, c, _ids(data, "owner_refs"))
    elif action == "remove-student":
        conn.execute("DELETE FROM course_members WHERE course_id=? AND owner_ref=?",
                     (cid, need_text(data, "owner_ref")))
    elif action == "add-teacher":
        for uid in (_ids(data,"user_ids") if "user_ids" in data else [need_text(data,"user_id")]):
            if not qualified(conn, c["org_id"], uid):
                raise Problem(403, "请选择本校已认证教师")
            if conn.execute("""SELECT 1 FROM course_members m JOIN students s ON s.owner_ref=m.owner_ref
                WHERE m.course_id=? AND s.user_id=?""", (cid, uid)).fetchone():
                raise Problem(409, "本班学生不能同时任课")
            conn.execute("INSERT INTO course_teachers VALUES(?,?) ON CONFLICT DO NOTHING", (cid, uid))
    elif action == "remove-teacher":
        uid = need_text(data, "user_id")
        if uid == p["user_id"]:
            raise Problem(409, "不能移除本人")
        conn.execute("DELETE FROM course_teachers WHERE course_id=? AND user_id=?", (cid, uid))
    else:
        raise Problem(404, "未知操作")
    return {"ok": True}


def _publish(conn, p, data):
    from teaching_materials import validate_attachments
    cid = need_text(data, "course_id")
    require_course(conn, p, cid, "teacher", True)
    aid = data.get("assignment_id")
    if aid:
        a = require_assignment(conn, p, aid, "teacher", True)
        if a["course_id"] != cid or a["state"] != "draft":
            raise Problem(409, "只能编辑本班草稿")
    else:
        aid = new_id("a-")
    state = data.get("state", "published")
    due = data.get("due_at")
    if state not in ("draft", "published") or (due is not None and (
            type(due) is not int or not 0 < due < 253402300800 or (state == "published" and due <= now()))):
        raise Problem(400, "状态或截止时间不正确")
    title = need_text(data, "title")
    desc = need_text(data, "description", 50000)
    rubric = data.get("rubric", {})
    if not isinstance(rubric, dict):
        raise Problem(400, "评分细则格式无效")
    attachments = _ids(data, "attachments", True) if "attachments" in data else []
    if attachments:
        validate_attachments(conn, cid, attachments)
    targets = _ids(data, "targets") if "targets" in data else []
    if targets:
        members = {r[0] for r in conn.execute("SELECT owner_ref FROM course_members WHERE course_id=?", (cid,))}
        if not members.issuperset(targets):
            raise Problem(400, "发放名单包含非本班学生")
    conn.execute("""INSERT INTO assignments(id,org_id,course_id,title,description,due_at,rubric_config,
        created_by,created_at,state,audience,attachments) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description,
        due_at=excluded.due_at,rubric_config=excluded.rubric_config,state=excluded.state,
        audience=excluded.audience,attachments=excluded.attachments""",
        (aid, p["org_id"], cid, title, desc, due, json.dumps(rubric), p["user_id"], now(), state,
         "selected" if targets else "all", json.dumps(attachments)))
    conn.execute("DELETE FROM assignment_targets WHERE assignment_id=?", (aid,))
    conn.executemany("INSERT INTO assignment_targets VALUES(?,?)", [(aid, ref) for ref in targets])
    return {"id": aid, "state": state, "course_id": cid}


def handle(conn, p, action, data):
    if action in ("teacher-apply", "qualify"):
        return _qualify(conn, p, action, data)
    if action == "directory":
        operator = p["role"] in ("org_admin", "org_operator")
        if not operator and not qualified(conn, p["org_id"], p["user_id"]):
            raise Problem(403, "无访问权限")
        rows = conn.execute("""SELECT m.user_id,m.name,m.student_id,s.owner_ref,u.display_name,q.status
            FROM org_memberships m JOIN users u ON u.id=m.user_id
            LEFT JOIN teacher_qualifications q ON q.user_id=m.user_id AND q.org_id=m.org_id
            LEFT JOIN students s ON s.user_id=m.user_id AND s.org_id=m.org_id
            WHERE m.org_id=? AND m.admission_status='active' AND m.left_at IS NULL AND u.disabled_at IS NULL
            AND (q.status='active' OR ?)
            ORDER BY m.name,m.user_id""", (p["org_id"], operator))
        return {"members": [dict(r) if operator else {key:r[key] for key in ("name","user_id","display_name","status")}
                            for r in rows]}
    if action == "course":
        return _create(conn, p, data)
    if action == "join":
        if p["role"] != "org_member":
            raise Problem(403, "只有学生可凭码加入")
        c = conn.execute("""SELECT * FROM courses WHERE join_code=? AND org_id=?
            AND teaching=1 AND join_open=1 AND archived=0""",
                         (need_text(data, "join_code", 6).upper(), p["org_id"])).fetchone()
        if not c:
            raise Problem(404, "班级码不可用")
        return _enrol(conn, c, [p["owner_ref"]])
    if action == "publish":
        return _publish(conn, p, data)
    if action == "delete":
        a = require_assignment(conn, p, need_text(data, "assignment_id"), "teacher", True)
        if data.get("confirm") is not True:
            raise Problem(400, "请确认删除作业")
        # Keep immutable receipts for historical accounting, never list a deleted assignment.
        conn.execute("UPDATE assignments SET state='deleted' WHERE id=?", (a["id"],))
        return {"deleted": True}
    return _membership(conn, p, action, data)
