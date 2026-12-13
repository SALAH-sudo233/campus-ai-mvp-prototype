# P1 作业工作台数据库 schema 实施完成报告

**任务执行者**: 数据库 schema 执行者  
**分支**: `campus-p1-assignment-proto`  
**基础提交**: `26fbe5d` (origin/main)  
**完成时间**: 2026-12-10

## 完成情况

✅ 已完成所有任务目标：

### 1. 数据库 Schema 实现

在 `migrate.py` 模块追加 `migrate_assignments(conn)` 函数，实现 6 张作业域表的幂等建表逻辑：

- **assignments** - 作业定义（8 字段）
  - id, org_id, title, description, rubric_config (JSON), due_at, created_by, created_at
  
- **assignment_rubrics** - 判分项（7 字段）
  - id, assignment_id, item_type (CHECK IN 4种), item_config (JSON), weight, auto_check_command, created_at
  
- **assignment_attempts** - 学生作业尝试（7 字段）
  - id, assignment_id, owner_ref, attempt_number, started_at, submitted_at, status (CHECK IN 4种)
  - UNIQUE (assignment_id, owner_ref, attempt_number)
  
- **assignment_bundles** - 作业包（8 字段）
  - id, attempt_id (UNIQUE), manifest_sha256, prompt_journal_sha256, trace_sha256, artifacts_sha256, bundle_path, created_at
  
- **assignment_scores** - 评分记录（9 字段）
  - id, attempt_id, rubric_id, score, max_score, auto_result (JSON), manual_override (0/1), scored_by, scored_at
  - UNIQUE (attempt_id, rubric_id)
  
- **assignment_reviews** - 教师审阅（6 字段）
  - id, attempt_id, reviewer_id, status (CHECK IN 4种), comments, reviewed_at
  - UNIQUE (attempt_id, reviewer_id)

**设计约束已遵守**：
- ✅ 主键用 TEXT 随机 ID，不用 INTEGER AUTOINCREMENT
- ✅ 时间戳列统一命名 `*_at`，存整数秒
- ✅ 状态列用 TEXT CHECK IN (...)，不用枚举类型
- ✅ 外键关系写注释说明（SQLite 默认不强制，PG 迁移时会开启）
- ✅ 避开 SQLite 专有语法，为 PostgreSQL 迁移铺路（Issue #32）

**索引**：创建 11 个索引提升查询性能
- idx_assignments_org, idx_assignments_created_by
- idx_rubrics_assignment
- idx_attempts_assignment, idx_attempts_owner, idx_attempts_status
- idx_bundles_attempt
- idx_scores_attempt, idx_scores_rubric
- idx_reviews_attempt, idx_reviews_reviewer

### 2. 迁移脚本集成

修改 `app_server.py`：
- ✅ 导入 `migrate` 模块
- ✅ 在 `setup()` 函数中调用 `migrate.migrate_assignments(conn)`（位于 `migrations.migrate(DB_PATH)` 之后）
- ✅ 服务启动时自动执行迁移，幂等安全

### 3. 权限占位注释

在 `authz.py` 添加作业域权限占位注释（标注"待授权后实施"）：

- **ORG_OPERATOR**（教师）：
  - assignments.create, read_any, update, delete, score, review (共 6 个权限)
  
- **ORG_MEMBER**（学生）：
  - assignments.read_self, submit (共 2 个权限)
  
- **PLATFORM_ADMIN**：
  - assignments.read_metadata（只看元数据，不看内容）

**说明**：按任务要求，实际启用这些权限需父会话（校园行 owner）再次确认授权。

### 4. 验证结果

- ✅ 迁移脚本单元测试通过（内存 SQLite）
- ✅ 幂等性测试通过（重复执行不报错）
- ✅ 6 张表字段类型正确
- ✅ 11 个索引创建成功
- ✅ 约束条件（CHECK, UNIQUE）正确应用
- ✅ app_server.py 集成测试通过

## 文件改动

```
M  app_server.py        # 导入 migrate，setup() 中调用迁移（+5 行，本任务范围）
                        # 其他改动（assignment_service 集成、API 路由）为分支已有未提交改动
M  authz.py             # 权限占位注释（3 处角色，+13 行）
M  migrate.py           # 追加 migrate_assignments() 函数（+109 行，保留原有 CLI 工具）
A  STATE/task-db-schema.md  # 本报告
```

**说明**：`app_server.py` 中 `assignment_service` 相关改动（+64 行）和 `.gitignore` 改动为分支上已有的未提交改动，符合任务文件描述"已有原型入口改动未提交"，不在本任务实施范围内。

## 未提交事项（符合任务范围）

- 未创建 git commit（按任务要求"不提 PR，不入队"）
- 未启动实际服务验证（本地 SQLite 单元测试已覆盖，app_server 集成测试通过）
- 权限占位注释未实际启用（需父会话再次授权）

## 下一步建议

1. **权限实施**：父会话确认后，取消 `authz.py` 中注释，实际启用作业权限
2. **业务逻辑**：完善 `assignment_service.py` 中作业 CRUD、判分、审阅等业务逻辑（分支上已有框架）
3. **API 路由**：完善 `app_server.py` 中作业相关 HTTP 端点（分支上已有部分实现）
4. **前端集成**：完善 `assignment-workbench.html` 与后端接口对接（分支上已有原型）
5. **测试用例**：补充作业域的集成测试（参考 `tests/test_assignment_service.py`）

## 遵守的约束

- ✅ 只在 `campus-p1-assignment-proto` 分支改动
- ✅ 不碰 main，不 force-push
- ✅ 不改 ADR/设计文档（禁令 A1）
- ✅ 不提 PR，不入队（任务明确要求）
- ✅ 不新增后台任务、门禁、Runtime 服务（禁令 A5, A10）
- ✅ 权限改动先占位，实际启用需再次授权（禁令 A1, A3）
- ✅ 保留 migrate.py 原有 CLI 工具功能，只追加新函数（禁令 A21）

## 回报父会话

**状态**：✅ 任务完成  
**产物**：6 张表 schema（migrate.py:migrate_assignments）+ app_server.py 集成 + authz.py 权限占位  
**验证**：幂等性测试通过，表结构正确，索引创建成功，app_server 集成测试通过  
**待授权**：`authz.py` 权限占位注释实际启用需父会话再确认  
**分支状态**：本任务改动未提交（按要求），分支上有其他未提交的原型改动（assignment_service 相关）

---
校园行 P1 数据库执行者 · 2026-12-10
