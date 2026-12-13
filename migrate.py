"""显式运行数据库迁移：python3 migrate.py [数据库路径]。可重复执行。

破坏性切换 New-API campus: token 使用独立入口：

    python3 migrate.py --relay-cutover            # 只列出，不删除
    python3 migrate.py --relay-cutover --apply    # 备份后要求输入 DELETE 确认
"""
import argparse

import app_server
import migrations
import relay


def _print_cutover(result):
    mode = "apply" if result["apply"] else "dry-run"
    print("relay-cutover:", mode, "matched:", result["matched"], "deleted:", result["deleted"])
    for token in result["tokens"]:
        print("  id=%s name=%s" % (token.get("id"), token.get("name")))
    if result.get("backup"):
        print("backup:", result["backup"])
    if result.get("manifest"):
        print("manifest:", result["manifest"])
    for item in result["failed"]:
        print("failed: id=%s error=%s" % (item.get("id"), item.get("error")))
    return 0 if not result["failed"] else 1


def _relay_cutover(args):
    client = relay.client_from_env()
    if not client.config.enabled:
        print("relay-cutover: New-API 未启用或凭据缺失（NEW_API_ENABLED/NEW_API_BASE_URL/NEW_API_TOKEN）")
        return 2
    confirm = None
    if args.apply:
        preview = relay.relay_cutover(client, relay_db=app_server.RELAY_DB, apply=False)
        _print_cutover(preview)
        if not preview["matched"]:
            return 0
        try:
            confirm = input("将删除上述 campus: 前缀 token。输入 DELETE 确认：").strip()
        except EOFError:
            confirm = None
    try:
        result = relay.relay_cutover(client, relay_db=app_server.RELAY_DB, apply=args.apply,
                                     backup_dir=args.backup, confirm=confirm)
    except ValueError as exc:
        print("relay-cutover:", exc)
        return 2
    return _print_cutover(result)


def main(argv=None):
    parser = argparse.ArgumentParser(description="校园平台数据库迁移与切换工具")
    parser.add_argument("db", nargs="?", default=app_server.DB_PATH, help="主数据库路径")
    parser.add_argument("--relay-cutover", action="store_true", help="清理 New-API 中 campus: 前缀 token")
    parser.add_argument("--apply", action="store_true", help="执行删除（默认只 dry-run）")
    parser.add_argument("--backup", help="切换备份目录")
    args = parser.parse_args(argv)
    if args.relay_cutover:
        return _relay_cutover(args)
    applied = migrations.migrate(args.db)
    relay.init(app_server.RELAY_DB)
    migrations.backfill_relay(app_server.RELAY_DB, args.db)
    print("applied:", applied)
    print("versions:", migrations.status(args.db))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())


# P1 作业工作台数据库 schema（校园行任务）
def migrate_assignments(conn):
    """幂等创建作业域 6 张表，适配 SQLite 并为 PG 迁移预留空间。
    
    设计约束：
    - 主键用 TEXT 随机 ID（asg_/att_/bnd_ 前缀 + 16 hex），不用 INTEGER AUTOINCREMENT
    - 时间戳列统一命名 *_at，存整数秒（CAST(strftime('%s','now') AS INTEGER)）
    - 状态列用 TEXT CHECK IN (...)，不用枚举类型
    - 外键约束写注释说明关系，SQLite 默认不强制但迁移 PG 时会开启
    """
    
    # 1. assignments - 作业定义
    conn.execute("""
        CREATE TABLE IF NOT EXISTS assignments (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL,  -- FK: organizations(id)
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            rubric_config TEXT NOT NULL DEFAULT '{}',  -- JSON: 判分配置（自动命令/模型判/文件判/人工判的组合）
            due_at INTEGER,  -- 截止时间，整数秒时间戳，NULL 表示无截止
            created_by TEXT NOT NULL,  -- FK: users(id)，作业创建者
            created_at INTEGER NOT NULL  -- 整数秒时间戳
        )
    """)
    
    # 2. assignment_rubrics - 判分项
    conn.execute("""
        CREATE TABLE IF NOT EXISTS assignment_rubrics (
            id TEXT PRIMARY KEY,
            assignment_id TEXT NOT NULL,  -- FK: assignments(id)
            item_type TEXT NOT NULL CHECK (item_type IN ('auto_command', 'model_judge', 'file_check', 'manual')),
            item_config TEXT NOT NULL DEFAULT '{}',  -- JSON: 判分项配置
            weight REAL NOT NULL DEFAULT 1.0,  -- 权重，用于计算总分
            auto_check_command TEXT,  -- 自动判分的命令模板，可调用模型或命令，依据来自作业包要素
            created_at INTEGER NOT NULL
        )
    """)
    
    # 3. assignment_attempts - 学生作业尝试
    conn.execute("""
        CREATE TABLE IF NOT EXISTS assignment_attempts (
            id TEXT PRIMARY KEY,
            assignment_id TEXT NOT NULL,  -- FK: assignments(id)
            owner_ref TEXT NOT NULL,  -- FK: students(owner_ref)，学生标识
            attempt_number INTEGER NOT NULL DEFAULT 1,  -- 同一学生对同一作业的第几次尝试
            started_at INTEGER NOT NULL,  -- 开始时间，整数秒时间戳
            submitted_at INTEGER,  -- 提交时间，NULL 表示未提交
            status TEXT NOT NULL CHECK (status IN ('in_progress', 'submitted', 'scored', 'returned')),
            UNIQUE (assignment_id, owner_ref, attempt_number)
        )
    """)
    
    # 4. assignment_bundles - 作业包
    conn.execute("""
        CREATE TABLE IF NOT EXISTS assignment_bundles (
            id TEXT PRIMARY KEY,
            attempt_id TEXT NOT NULL UNIQUE,  -- FK: assignment_attempts(id)，一个尝试对应一个作业包
            manifest_sha256 TEXT NOT NULL,  -- 作业包清单文件 SHA256
            prompt_journal_sha256 TEXT,  -- 提示词日志文件 SHA256
            trace_sha256 TEXT,  -- 追踪日志文件 SHA256
            artifacts_sha256 TEXT,  -- 产出文件 SHA256
            bundle_path TEXT NOT NULL,  -- 作业包文件存服务端目录，库只存路径与 sha256
            created_at INTEGER NOT NULL
        )
    """)
    
    # 5. assignment_scores - 评分记录
    conn.execute("""
        CREATE TABLE IF NOT EXISTS assignment_scores (
            id TEXT PRIMARY KEY,
            attempt_id TEXT NOT NULL,  -- FK: assignment_attempts(id)
            rubric_id TEXT NOT NULL,  -- FK: assignment_rubrics(id)
            score REAL NOT NULL,  -- 该项得分
            max_score REAL NOT NULL,  -- 该项满分
            auto_result TEXT,  -- JSON: 自动判分的原始输出（命令 stdout / 模型响应）
            manual_override INTEGER NOT NULL DEFAULT 0,  -- 0/1，教师是否手工改过这项分数
            scored_by TEXT,  -- FK: users(id)，打分者（自动判分时为 NULL，人工判分时为教师 user_id）
            scored_at INTEGER NOT NULL,  -- 打分时间，整数秒时间戳
            UNIQUE (attempt_id, rubric_id)  -- 一个尝试的每个判分项只有一条评分记录
        )
    """)
    
    # 6. assignment_reviews - 教师审阅
    conn.execute("""
        CREATE TABLE IF NOT EXISTS assignment_reviews (
            id TEXT PRIMARY KEY,
            attempt_id TEXT NOT NULL,  -- FK: assignment_attempts(id)
            reviewer_id TEXT NOT NULL,  -- FK: users(id)，审阅教师
            status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'returned', 'archived')),
            comments TEXT NOT NULL DEFAULT '',  -- 教师审阅意见
            reviewed_at INTEGER NOT NULL,  -- 审阅时间，整数秒时间戳
            UNIQUE (attempt_id, reviewer_id)  -- 一个尝试的每个审阅者只有一条审阅记录
        )
    """)
    
    # 创建索引提升查询性能
    conn.execute("CREATE INDEX IF NOT EXISTS idx_assignments_org ON assignments(org_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_assignments_created_by ON assignments(created_by)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_rubrics_assignment ON assignment_rubrics(assignment_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_attempts_assignment ON assignment_attempts(assignment_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_attempts_owner ON assignment_attempts(owner_ref)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_attempts_status ON assignment_attempts(status)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_bundles_attempt ON assignment_bundles(attempt_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_scores_attempt ON assignment_scores(attempt_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_scores_rubric ON assignment_scores(rubric_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_reviews_attempt ON assignment_reviews(attempt_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_reviews_reviewer ON assignment_reviews(reviewer_id)")


# P1 RAG 知识库 + 问答会话 schema（校园行闭环：课件检索工具后端 + 问答落库）
def migrate_rag(conn):
    """幂等创建 RAG 知识库与问答会话表，适配 SQLite 并为 PG/pgvector 迁移预留空间。

    设计约束与 migrate_assignments 一致：TEXT 随机 ID、整数秒时间戳、状态列 CHECK。
    向量存储：原型用 embedding BLOB（float32 字节）+ numpy 余弦检索；
    生产迁 PostgreSQL 时将 embedding BLOB 改为 pgvector 的 vector(dim)，检索改 <=> 余弦算子。
    scope 列支持校内外共用知识库按范围过滤（course:xxx / global）。
    """
    # 1. rag_documents - 课件/教案文档
    conn.execute("""
        CREATE TABLE IF NOT EXISTS rag_documents (
            id TEXT PRIMARY KEY,
            scope TEXT NOT NULL DEFAULT 'global',  -- course:<id> 或 global，校内外共用按此过滤
            title TEXT NOT NULL,
            source_path TEXT NOT NULL,  -- 固化的来源路径，问答出处锚点
            content_sha256 TEXT NOT NULL,
            chunk_count INTEGER NOT NULL DEFAULT 0,
            uploaded_by TEXT NOT NULL,  -- FK: users(id)，上传教师
            created_at INTEGER NOT NULL
        )
    """)
    # 2. rag_chunks - 切块 + 归一化向量 + 固化来源索引
    conn.execute("""
        CREATE TABLE IF NOT EXISTS rag_chunks (
            id TEXT PRIMARY KEY,
            doc_id TEXT NOT NULL,  -- FK: rag_documents(id)
            scope TEXT NOT NULL DEFAULT 'global',
            chunk_index INTEGER NOT NULL,  -- 块序号，固化来源位置
            text TEXT NOT NULL,
            embedding BLOB NOT NULL,  -- float32 归一化向量字节；PG 迁移改 vector(dim)
            embedding_dim INTEGER NOT NULL,
            embedding_model TEXT NOT NULL,  -- 嵌入模型名，便于重嵌/一致性校验
            source_path TEXT NOT NULL,  -- 固化来源路径（冗余，便于检索直接返回）
            created_at INTEGER NOT NULL,
            UNIQUE (doc_id, chunk_index)
        )
    """)
    # 3. qa_sessions - 问答会话（与作业会话隔离，独立落库）
    conn.execute("""
        CREATE TABLE IF NOT EXISTS qa_sessions (
            id TEXT PRIMARY KEY,
            owner_ref TEXT NOT NULL,  -- FK: students(owner_ref)
            scope TEXT NOT NULL DEFAULT 'global',  -- 问答所挂知识库范围
            entry TEXT NOT NULL CHECK (entry IN ('campus', 'ailab')),  -- 校内/校外入口
            mode TEXT NOT NULL CHECK (mode IN ('answer', 'guide')),  -- 回答/引导模式
            dsh_session_id TEXT,  -- DSH session，和作业 session 严格隔离
            turn_count INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_rag_docs_scope ON rag_documents(scope)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_rag_chunks_doc ON rag_chunks(doc_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_rag_chunks_scope ON rag_chunks(scope)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_qa_sessions_owner ON qa_sessions(owner_ref)")


# P1 课程体系 schema（coursework 前端集成：课程码 + 课程-班级-作业关联）
def migrate_courses(conn):
    """幂等创建课程体系表，支撑 coursework 前端的课程码加入与师生双端联动。

    与 assignments 表的关系：assignments.rubric_config.course_id 关联 courses.id；
    课程码 join_code 是学生加入课程的 6 位码。为 PG 迁移预留（TEXT 主键、整数时间）。
    """
    conn.execute("""
        CREATE TABLE IF NOT EXISTS courses (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL,              -- FK: organizations(id)
            code TEXT NOT NULL,                -- 课程编号，如 CS102
            join_code TEXT NOT NULL UNIQUE,    -- 6 位课程码，学生加入用
            name TEXT NOT NULL,
            term TEXT NOT NULL DEFAULT '',
            kb_scope TEXT,                     -- 关联 RAG 知识库范围 course:<id>
            teacher_id TEXT NOT NULL,          -- FK: users(id)
            created_at INTEGER NOT NULL
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS course_members (
            id TEXT PRIMARY KEY,
            course_id TEXT NOT NULL,           -- FK: courses(id)
            owner_ref TEXT NOT NULL,           -- FK: students(owner_ref)
            class_label TEXT NOT NULL DEFAULT '',
            joined_at INTEGER NOT NULL,
            UNIQUE (course_id, owner_ref)
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_courses_org ON courses(org_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_courses_join ON courses(join_code)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_course_members_course ON course_members(course_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_course_members_owner ON course_members(owner_ref)")
