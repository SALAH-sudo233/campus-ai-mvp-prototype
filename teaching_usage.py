"""课内教学用量、额度与实验奖励账本。

对外接口（owner 统一挂载到 POST /api/coursework/<action>）::

    migrate(conn)                     # 增量建表，可重复执行，不删除旧数据
    handle(conn, p, action, data)     # action 不含前缀，data 为 JSON 对象
    check_budget(conn, p, course_id, kind) -> int
                                      # 课前校验个人课内额度，不足抛 Problem

action：
    pool      平台给班级核拨总额度。data={"course_id", "total"}
              以 total 为班级目标总额（幂等：同值重试不重复核拨）；
              同一组织各班总额不得超过 organizations.quota_limit。
    allocate  教师给本班成员分配额度。data={"course_id", "owner_ref", "amount"}
              平台管理员另可为任课教师分配其本人教学额度；
              调整已分配额度时须带 previous_amount。教师教学额度直接由学校核拨。
    budget    查询额度。data={"course_id"}
              学生只看本人；任课教师/平台管理员看班级汇总与按人明细。
    usage     接收执行端本轮用量。data={"course_id", "request_id",
              "kind": "assignment"|"qa"|"teacher", "assignment_id",
              "input_tokens", "output_tokens"}
              按 request_id 幂等，重试不重复入账；最后一轮超耗如实记录，
              不自动转扣个人余额。作业用量校验定向与作业归属。
    reward    学生正式提交后手动领取一次实验奖励。data={"assignment_id"}
              每人每份作业只发一次 10000，同时写 students.balance 与 ledger。

口径：
    - 班级/个人用量一律由 teaching_usage_events 明细聚合，不读网关遥测，
      也不把遥测重复加进教学账本。
    - 教学额度是独立账本，不并入学生的个人余额；额度耗尽只影响新的课内请求，
      正式提交始终允许。
    - 所有写操作要求课程未归档；课程/作业/成员权限由 teaching_core 统一判定。
"""

from teaching_core import Problem, need_text, new_id, now, require_assignment, require_course

REWARD_AMOUNT = 10000
USAGE_KINDS = ("assignment", "qa", "teacher")
MAX_TOKENS = 10 ** 9


def migrate(conn):
    """增量创建教学用量账本表；只补缺失对象，不删除或重写旧数据。"""
    conn.execute("""
        CREATE TABLE IF NOT EXISTS teaching_pools (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL,
            course_id TEXT NOT NULL UNIQUE,
            total INTEGER NOT NULL,
            created_by TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS teaching_quota_allocations (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL,
            course_id TEXT NOT NULL,
            owner_ref TEXT NOT NULL,
            amount INTEGER NOT NULL,
            allocated_by TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            UNIQUE (course_id, owner_ref)
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS teaching_usage_events (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL,
            course_id TEXT NOT NULL,
            owner_ref TEXT NOT NULL,
            assignment_id TEXT,
            kind TEXT NOT NULL CHECK (kind IN ('assignment', 'qa', 'teacher')),
            input_tokens INTEGER NOT NULL,
            output_tokens INTEGER NOT NULL,
            request_id TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            UNIQUE (course_id, owner_ref, request_id)
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS teaching_rewards (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL,
            course_id TEXT NOT NULL,
            assignment_id TEXT NOT NULL,
            owner_ref TEXT NOT NULL,
            amount INTEGER NOT NULL,
            ledger_request_id TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            UNIQUE (assignment_id, owner_ref)
        )
    """)
    if "teacher" not in {r[1] for r in conn.execute("PRAGMA table_info(teaching_quota_allocations)")}:
        conn.execute("ALTER TABLE teaching_quota_allocations ADD COLUMN teacher INTEGER NOT NULL DEFAULT 0")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_teaching_pools_org ON teaching_pools(org_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_teaching_alloc_course ON teaching_quota_allocations(course_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_teaching_alloc_owner ON teaching_quota_allocations(owner_ref)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_teaching_usage_course ON teaching_usage_events(course_id, owner_ref)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_teaching_rewards_owner ON teaching_rewards(owner_ref)")


def _int_field(data, key, *, minimum=0, maximum=None, required=True):
    raw = data.get(key)
    if raw is None or raw == "":
        if required:
            raise Problem(400, "缺少 %s" % key)
        return 0
    if type(raw) is not int:
        raise Problem(400, "%s 必须是整数" % key)
    try:
        value = int(raw)
    except (TypeError, ValueError):
        raise Problem(400, "%s 必须是整数" % key)
    if value < minimum or (maximum is not None and value > maximum):
        raise Problem(400, "%s 超出允许范围" % key)
    return value


def _owner_ref(p):
    owner_ref = str(p.get("owner_ref") or "").strip()
    if not owner_ref:
        raise Problem(403, "当前身份没有教学账本引用")
    return owner_ref


def _actor(p):
    """操作者标识：平台管理员没有 owner_ref，用 user_id 记账。"""
    return str(p.get("owner_ref") or p.get("user_id") or "").strip()


def _course(conn, p, course_id, role="any", write=False):
    return require_course(conn, p, course_id, role=role, write=write)


def _platform_course(conn, p, course_id, write=False):
    """平台管理员没有组织，按课程本身核验；非平台身份仍走统一授权。"""
    if not _is_platform(p):
        return _course(conn, p, course_id, role="any", write=write)
    course = conn.execute(
        "SELECT * FROM courses WHERE id = ? AND teaching = 1", (course_id,)
    ).fetchone()
    if course is None:
        raise Problem(404, "教学班不存在")
    if write and course["archived"]:
        raise Problem(409, "教学班已归档")
    return course


def _is_teacher(conn, p, course_id):
    try:
        require_course(conn, p, course_id, role="teacher")
    except Problem:
        return False
    return True


def _is_platform(p):
    return str(p.get("role") or "") == "platform_admin"


def _pool_row(conn, course_id):
    return conn.execute("SELECT * FROM teaching_pools WHERE course_id = ?", (course_id,)).fetchone()


def _alloc_row(conn, course_id, owner_ref):
    return conn.execute(
        "SELECT * FROM teaching_quota_allocations WHERE course_id = ? AND owner_ref = ?",
        (course_id, owner_ref),
    ).fetchone()


def _class_allocated(conn, course_id):
    row = conn.execute(
        "SELECT COALESCE(SUM(amount), 0) AS n FROM teaching_quota_allocations WHERE course_id = ? AND teacher=0",
        (course_id,),
    ).fetchone()
    return int(row["n"] or 0)


def _used(conn, course_id, owner_ref=None, kinds=None):
    sql = "SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS n FROM teaching_usage_events WHERE course_id = ?"
    params = [course_id]
    if owner_ref is not None:
        sql += " AND owner_ref = ?"
        params.append(owner_ref)
    if kinds:
        sql += " AND kind IN (" + ",".join("?" for _ in kinds) + ")"
        params.extend(kinds)
    return int(conn.execute(sql, tuple(params)).fetchone()["n"] or 0)


def _personal_view(conn, course_id, owner_ref):
    alloc = _alloc_row(conn, course_id, owner_ref)
    allocated = int(alloc["amount"] or 0) if alloc else 0
    by_kind = dict.fromkeys(USAGE_KINDS, 0)
    by_kind.update(conn.execute("""SELECT kind, SUM(input_tokens+output_tokens) FROM teaching_usage_events
        WHERE course_id=? AND owner_ref=? GROUP BY kind""", (course_id, owner_ref)))
    used = sum(by_kind.values())
    return {
        "owner_ref": owner_ref, "by_kind": by_kind,
        "allocated": allocated,
        "used": used,
        "remaining": allocated - used,
    }


def _class_view(conn, course_id):
    pool = _pool_row(conn, course_id)
    total = int(pool["total"] or 0) if pool else 0
    allocated = _class_allocated(conn, course_id)
    used = _used(conn, course_id, kinds=("assignment","qa"))
    return {
        "total": total,
        "allocated": allocated,
        "unallocated": total - allocated,
        "used": used,
        "remaining": total - used,
    }


def _member_rows(conn, course_id):
    """任课教师可见的本班按人明细；只由额度分配与用量明细聚合。"""
    rows = conn.execute(
        "SELECT a.owner_ref, a.amount AS allocated, "
        "COALESCE((SELECT SUM(u.input_tokens + u.output_tokens) FROM teaching_usage_events u "
        "          WHERE u.course_id = a.course_id AND u.owner_ref = a.owner_ref), 0) AS used "
        "FROM teaching_quota_allocations a WHERE a.course_id = ? ORDER BY a.owner_ref",
        (course_id,),
    ).fetchall()
    members = []
    for row in rows:
        allocated = int(row["allocated"] or 0)
        used = int(row["used"] or 0)
        members.append({
            "owner_ref": row["owner_ref"],
            "allocated": allocated,
            "used": used,
            "remaining": allocated - used,
        })
    return members


def _org_id_and_limit(conn, org_id):
    row = conn.execute("SELECT quota_limit FROM organizations WHERE id = ?", (org_id,)).fetchone()
    limit = row["quota_limit"] if row and row["quota_limit"] is not None else None
    return (int(limit) if limit is not None else None)


def _org_other_class_total(conn, org_id, course_id):
    row = conn.execute(
        "SELECT COALESCE(SUM(total), 0) AS n FROM teaching_pools WHERE org_id = ? AND course_id != ?",
        (org_id, course_id),
    ).fetchone()
    return int(row["n"] or 0)


def _handle_pool(conn, p, data):
    course_id = need_text(data, "course_id", 200)
    total = _int_field(data, "total", minimum=0, maximum=10 ** 12)
    if not _is_platform(p):
        raise Problem(403, "只有平台管理员可以给班级核拨额度")
    course = _platform_course(conn, p, course_id, write=True)
    org_id = course["org_id"]
    limit = _org_id_and_limit(conn, org_id)
    current = _pool_row(conn, course_id)
    current_total = int(current["total"] or 0) if current else 0
    if current and total < current_total:
        raise Problem(409, "班级额度不能低于已核拨总额")
    if limit is None:
        raise Problem(409, "学校额度尚未核定")
    if limit is not None:
        other = _org_other_class_total(conn, org_id, course_id) + _teacher_allocated(conn, org_id)
        if other + total > limit:
            raise Problem(409, "核拨后超过组织总额度")
    if current and total == current_total:
        return {
            "course_id": course_id,
            "org_id": org_id,
            "total": total,
            "org_limit": limit,
            "idempotent": True,
        }
    stamp = now()
    if current:
        conn.execute(
            "UPDATE teaching_pools SET total = ?, updated_at = ? WHERE course_id = ?",
            (total, stamp, course_id),
        )
    else:
        conn.execute(
            "INSERT INTO teaching_pools (id, org_id, course_id, total, created_by, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (new_id("tpool"), org_id, course_id, total, _actor(p), stamp, stamp),
        )
    return {
        "course_id": course_id,
        "org_id": org_id,
        "total": total,
        "org_limit": limit,
        "idempotent": False,
    }


def _is_teacher_ref(conn, course, owner_ref):
    """owner_ref 可能不是 user_id；任课关系按 user_id 存，经 students 换算。"""
    owner_ref = str(owner_ref)
    row = conn.execute("SELECT user_id FROM students WHERE owner_ref=? AND org_id=?",
                       (owner_ref, course["org_id"])).fetchone()
    return bool(row and conn.execute(
        "SELECT 1 FROM course_teachers WHERE course_id = ? AND user_id = ?",
        (course["id"], row["user_id"])).fetchone() is not None)


def _teacher_allocated(conn, org_id):
    return conn.execute("SELECT COALESCE(SUM(amount),0) FROM teaching_quota_allocations WHERE org_id=? AND teacher=1",
                        (org_id,)).fetchone()[0]


def _handle_allocate(conn, p, data):
    course_id = need_text(data, "course_id", 200)
    owner_ref = need_text(data, "owner_ref", 200)
    amount = _int_field(data, "amount", minimum=1, maximum=10 ** 12)
    platform = _is_platform(p)
    course = _platform_course(conn, p, course_id, write=True) if platform else _course(
        conn, p, course_id, role="teacher", write=True)
    if platform:
        if not _is_teacher_ref(conn, course, owner_ref):
            raise Problem(400, "平台只能为任课教师分配本人教学额度")
    else:
        if _is_teacher_ref(conn, course, owner_ref):
            raise Problem(403, "教师本人教学额度只能由平台分配")
        member = conn.execute(
            "SELECT 1 FROM course_members WHERE course_id = ? AND owner_ref = ?",
            (course_id, owner_ref),
        ).fetchone()
        if member is None:
            raise Problem(404, "该成员不在本教学班")
    pool = _pool_row(conn, course_id)
    previous = _alloc_row(conn, course_id, owner_ref)
    old = previous["amount"] if previous else 0
    if previous and bool(previous["teacher"]) != platform:
        raise Problem(409, "该账号的原额度归属不同")
    if previous and amount != old and data.get("previous_amount") != old:
        raise Problem(409, "额度已更新，请核对后重试")
    if amount < _used(conn, course_id, owner_ref):
        raise Problem(409, "额度不能低于已用量")
    if platform:
        limit = _org_id_and_limit(conn, course["org_id"])
        allocated = _org_other_class_total(conn, course["org_id"], "") + _teacher_allocated(conn, course["org_id"])
        if limit is None or allocated - old + amount > limit:
            raise Problem(409, "分配后超过学校总额度")
    elif not pool or _class_allocated(conn, course_id) - old + amount > pool["total"]:
        raise Problem(409, "班级可分配余额不足")
    conn.execute(
        "INSERT INTO teaching_quota_allocations "
        "(id, org_id, course_id, owner_ref, amount, allocated_by, created_at, teacher) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(course_id,owner_ref) DO UPDATE SET "
        "amount=excluded.amount,allocated_by=excluded.allocated_by,created_at=excluded.created_at",
        (new_id("talloc"), course["org_id"], course_id, owner_ref, amount, _actor(p), now(), int(platform)),
    )
    view = _personal_view(conn, course_id, owner_ref)
    return {
        "course_id": course_id,
        "owner_ref": owner_ref,
        "amount": amount,
        "personal": view,
        "class": _class_view(conn, course_id),
    }


def _handle_budget(conn, p, data):
    course_id = need_text(data, "course_id", 200)
    _platform_course(conn, p, course_id, write=False)
    owner_ref = _actor(p)
    personal = _personal_view(conn, course_id, owner_ref)
    if _is_platform(p) or _is_teacher(conn, p, course_id):
        class_view = _class_view(conn, course_id)
        return {
            "course_id": course_id,
            "role": "teacher" if not _is_platform(p) else "platform_admin",
            "personal": personal,
            "class": class_view,
            "members": _member_rows(conn, course_id),
        }
    return {
        "course_id": course_id,
        "role": "student",
        "personal": personal,
    }


def _handle_usage(conn, p, data):
    course_id = need_text(data, "course_id", 200)
    request_id = need_text(data, "request_id", 200)
    kind = need_text(data, "kind", 20)
    if kind not in USAGE_KINDS:
        raise Problem(400, "kind 必须是 assignment/qa/teacher")
    assignment_id = str(data.get("assignment_id") or "").strip()
    if kind == "assignment" and not assignment_id:
        raise Problem(400, "作业用量必须提供 assignment_id")
    input_tokens = _int_field(data, "input_tokens", minimum=0, maximum=MAX_TOKENS)
    output_tokens = _int_field(data, "output_tokens", minimum=0, maximum=MAX_TOKENS)
    if kind == "teacher":
        course = _course(conn, p, course_id, role="teacher", write=True)
    elif kind == "assignment":
        course = _course(conn, p, course_id, role="student", write=True)
    else:
        course = _course(conn, p, course_id, role="student", write=True)
    if kind == "assignment":
        assignment = require_assignment(conn, p, assignment_id, role="student", write=True)
        if str(assignment["course_id"] or "") != course_id:
            raise Problem(404, "作业不属于本教学班")
    owner_ref = _owner_ref(p)
    existing = conn.execute(
        "SELECT * FROM teaching_usage_events WHERE course_id = ? AND owner_ref = ? AND request_id = ?",
        (course_id, owner_ref, request_id),
    ).fetchone()
    if existing is not None:
        if (existing["kind"] != kind or str(existing["assignment_id"] or "") != assignment_id
                or existing["input_tokens"] != input_tokens or existing["output_tokens"] != output_tokens):
            raise Problem(409, "request_id 已用于另一笔用量")
        return {
            "duplicate": True,
            "usage": _usage_view(existing),
            "personal": _personal_view(conn, course_id, owner_ref),
        }
    conn.execute(
        "INSERT INTO teaching_usage_events "
        "(id, org_id, course_id, owner_ref, assignment_id, kind, input_tokens, output_tokens, "
        "request_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (new_id("tuse"), course["org_id"], course_id, owner_ref,
         assignment_id or None, kind, input_tokens, output_tokens, request_id, now()),
    )
    row = conn.execute(
        "SELECT * FROM teaching_usage_events WHERE course_id = ? AND owner_ref = ? AND request_id = ?",
        (course_id, owner_ref, request_id),
    ).fetchone()
    return {
        "duplicate": False,
        "usage": _usage_view(row),
        "personal": _personal_view(conn, course_id, owner_ref),
    }


def _usage_view(row):
    return {
        "id": row["id"],
        "course_id": row["course_id"],
        "owner_ref": row["owner_ref"],
        "assignment_id": row["assignment_id"],
        "kind": row["kind"],
        "input_tokens": int(row["input_tokens"]),
        "output_tokens": int(row["output_tokens"]),
        "total_tokens": int(row["input_tokens"]) + int(row["output_tokens"]),
        "request_id": row["request_id"],
        "created_at": row["created_at"],
    }


def _handle_reward(conn, p, data):
    assignment_id = need_text(data, "assignment_id", 200)
    assignment = require_assignment(conn, p, assignment_id, role="student", write=True)
    owner_ref = _owner_ref(p)
    course_id = str(assignment["course_id"] or "")
    if not course_id:
        raise Problem(409, "作业未关联教学班")
    course = _course(conn, p, course_id, role="student", write=False)
    existing = conn.execute(
        "SELECT * FROM teaching_rewards WHERE assignment_id = ? AND owner_ref = ?",
        (assignment_id, owner_ref),
    ).fetchone()
    if existing is not None:
        return _reward_result(conn, existing, duplicate=True)
    try:
        from teaching_submissions import has_submission
    except ImportError:
        raise Problem(500, "提交模块未就绪，暂时无法核验正式提交")
    if not has_submission(conn, assignment_id, owner_ref):
        raise Problem(409, "正式提交成功后才能领取实验奖励")
    student = conn.execute("SELECT * FROM students WHERE owner_ref = ?", (owner_ref,)).fetchone()
    if student is None:
        raise Problem(404, "学生账户不存在")
    ledger_request_id = "teaching_reward:%s:%s" % (assignment_id, owner_ref)
    conn.execute(
        "INSERT INTO teaching_rewards "
        "(id, org_id, course_id, assignment_id, owner_ref, amount, ledger_request_id, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (new_id("treward"), course["org_id"], course_id, assignment_id, owner_ref,
         REWARD_AMOUNT, ledger_request_id, now()),
    )
    conn.execute("UPDATE students SET balance = balance + ? WHERE owner_ref = ?",
                 (REWARD_AMOUNT, owner_ref))
    conn.execute(
        "INSERT INTO ledger "
        "(owner_ref, user_id, org_id, title, amount, kind, request_id, created_at) "
        "VALUES (?, ?, ?, '作业实验奖励', ?, 'reward', ?, ?)",
        (owner_ref, student["user_id"], course["org_id"], REWARD_AMOUNT,
         ledger_request_id, now()),
    )
    row = conn.execute(
        "SELECT * FROM teaching_rewards WHERE assignment_id = ? AND owner_ref = ?",
        (assignment_id, owner_ref),
    ).fetchone()
    return _reward_result(conn, row, duplicate=False)


def _reward_result(conn, row, duplicate):
    student = conn.execute("SELECT balance FROM students WHERE owner_ref = ?",
                           (row["owner_ref"],)).fetchone()
    return {
        "rewarded": True,
        "duplicate": duplicate,
        "amount": int(row["amount"]),
        "assignment_id": row["assignment_id"],
        "owner_ref": row["owner_ref"],
        "ledger_request_id": row["ledger_request_id"],
        "balance": int(student["balance"] or 0) if student else None,
    }


def check_budget(conn, p, course_id, kind):
    """课前额度校验：返回剩余额度；未分配或已耗尽抛 Problem(409)。"""
    course_id = str(course_id or "").strip()
    kind = str(kind or "").strip()
    if not course_id:
        raise Problem(400, "缺少 course_id")
    if kind not in USAGE_KINDS:
        raise Problem(400, "kind 必须是 assignment/qa/teacher")
    _course(conn, p, course_id, role="any", write=False)
    owner_ref = _owner_ref(p)
    alloc = _alloc_row(conn, course_id, owner_ref)
    allocated = int(alloc["amount"] or 0) if alloc else 0
    if allocated <= 0:
        raise Problem(409, "尚未分配课内额度")
    remaining = allocated - _used(conn, course_id, owner_ref)
    if remaining <= 0:
        raise Problem(409, "课内额度已用完")
    return remaining


_HANDLERS = {
    "pool": _handle_pool,
    "allocate": _handle_allocate,
    "budget": _handle_budget,
    "usage": _handle_usage,
    "reward": _handle_reward,
}


def handle(conn, p, action, data):
    """路由入口；事务、提交和连接关闭由 owner 负责。"""
    handler = _HANDLERS.get(str(action or ""))
    if handler is None:
        raise Problem(404, "未知的用量操作")
    if not isinstance(data, dict):
        raise Problem(400, "请求体必须是 JSON 对象")
    return handler(conn, p, data)
