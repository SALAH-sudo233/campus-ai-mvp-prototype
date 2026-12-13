# 学生作业工作台原型入口（campus-p1-assignment-proto）

分支 `campus-p1-assignment-proto`，基线 `origin/main` `26fbe5d`。改动全部在工作区，未提交、未 push、未提 PR、未入队。

## 启动

```bash
cd /opt/codex-tasks/controller/hust-campus-ai-prototype
DEMO_DB=/tmp/campus-wb/demo-backend.sqlite \
DEMO_RELAY_DB=/tmp/campus-wb/demo-relay.sqlite \
DEMO_ALLOW_LOGIN=1 ADMIN_USERNAME=demo-admin ADMIN_PASSWORD=<自设临时值> \
PORT=8093 HOST=127.0.0.1 python3 server.py
```

- 入口：`http://127.0.0.1:8093/assignment-workbench.html`
- 作业包落在 `DEMO_DB` 同级的 `assignment-jobs/`（上例即 `/tmp/campus-wb/assignment-jobs/`），已在 `.gitignore`。
- 运行依赖：`node`，以及评测 runner 里已安装的 DSH（默认 `/opt/codex-tasks/controller/campus-harness-eval-20261208/runner`，可用 `DSH_RUNNER_ROOT` 改）。
- 凭据：只从 `/opt/codex-tasks/controller/credentials/unified-models-key` 读入进程内存，只注入 DSH 子进程环境。

## 页面结构

文件 `assignment-workbench.html`，截图在 `STATE/screenshots/`。

1. 左导：浣溪AI Lab 极光侧栏，当前项“作业工作台”，底部“本次会话”卡片（单学生、模型、DSH 版本、消费路径 A）。
2. 当前作业：题目 `A1 学生作业：销售数据分析`，题目输入文件 `sales.csv`。
3. ① 执行：Prompt 编辑框（默认题目原文）和“执行一次”。
4. ② 迭代轨迹：每次执行是一个回合，显示 Prompt 摘要、sha256、耗时、结束原因。同一作业里再次执行，追加回合并沿用同一 DSH session。
5. ③ 作业包四部分：manifest、prompt_journal、trace、artifacts（文件、大小、sha256，点文件名预览内容）。
6. 未登录时弹出身份层，可一键进入学生演示态（`/api/demo/login`），或去学生端登录。

| 截图 | 内容 |
| --- | --- |
| `01-auth-gate.png` | 未登录身份层 |
| `02-workbench-ready.png` | 登录后，题目与 Prompt |
| `03-running.png` | 真实 DSH 执行中 |
| `04-run1-bundle.png` | 第一回合后的作业包 |
| `05-artifact-preview.png` | 产物预览 |
| `06-run2-iteration.png` | 追加第二回合后的迭代轨迹与作业包 |
| `07-proto-switcher-bar.png` | 带 `?proto_debug=1` 时的顶部切换栏 |

## 接口

均要求学生登录，作业运行按 `owner_ref` 隔离，别人的作业返回 404。

- `GET /api/assignments`：作业列表
- `GET /api/assignments/{id}`：单个作业
- `POST /api/assignments/run`：执行一个回合，带 `jobId` 则在原作业上追加
- `GET /api/assignments/jobs/{job_id}`：作业包视图
- `GET /api/assignments/jobs/{job_id}/artifact?path=...`：产物文本，拒绝路径穿越

## 一次真实演示（真实 DSH，页面操作两个回合）

作业 `job-20261209-140040-79b622e7`，模型 `deepseek/deepseek-v4.1-flash`，网关 `https://models.aihuanxi.ai/v1`，DSH `0.2.2-rc.5`。

- 状态：`completed`，2 个回合，自动续写 0 次，两回合共用 `session-f4bb1959-8d6d-43cb-8c7d-6d3c3a4ad641`。
- 回合 1 是题目原文，回合 2 追加“在 report.md 末尾新增结论与建议”。
- 用量（壳自报 `step_end.usage`，两回合合计 10 步）：input 10064，output 3682，total 91698，cache_read 77952。已与两个回合原始事件文件逐项核对一致。
- token_name：`campus:stu_1029cd2588b54ede:req-435f5b17`，只有名字。
- manifest 里 `prompt_journal_sha256` 为 `e413d1fb...e8681`，`trace_sha256` 为 `b717b3d0...f1e72`。
- artifacts：
  - `report.md`，2065 字节，sha256 `e441d7d33e3a0827ba33f3669142cd68ed57f6fd9437e25c62194630f5f4ea8e`
  - `summary.json`，390 字节，sha256 `e02a6cc0a2778da1a814bd2d3ed97c531fc347554043065c3515f2add2ddd792`
- 结果核对：`summary.json` 与用 CSV 重新计算的结果一致。图书 24 件 778.10，文具 55 件 478.50，饮品 142 件 1486.00，电子产品 14 件 4345.00，`top_category=电子产品`，`total_amount=7087.60`。

## 风格对齐

- 沿用 `student-portal.html` 的 ModelScope/极光 token：主色 `#624AFF`、字体栈、20px 卡片、极光左导、渐变主按钮，不引入新 UI 框架。
- 复用站内 `portal-api.js`（`PortalAPI.createClient`、`initProtoDebugBar`）。顶部 32px 切换栏与站内一样默认隐藏，URL 带 `?proto_debug=1` 才显示（截图 `07-proto-switcher-bar.png`）。
- 切换栏左半部分（`✦ 原型总览`、`① 学生端`、`② 学院大盘`、`③ 运营端`、`④ 平台管理端`）与 `student-portal.html` 逐字相同。
- 切换栏右半部分“学生态”只有 3 个胶囊（已认证、登录页、游客浏览），`student-portal.html` 有 5 个。缺的“待审核”“风控冻结”是 student-portal 页内的状态模拟，本页没有对应状态，所以没放。“登录页”“游客浏览”在这里是跳转到 `index.html?tab=token` 的链接，不是状态切换。这一点与任务里“切换栏文案与站内一致”不完全吻合，是否要补齐请 owner 定。
- 页面中文，`<html lang="zh-CN">`。
- 浏览器核对值：`--primary` 为 `#624AFF`，字体为 `PingFang SC` 栈。

## 与已定口径的对应

- 壳逻辑：manifest、prompt_journal、trace、artifacts（带 sha256）四部分对齐 `campus-shell-proto-20261208`，假执行器换成真实 DSH。调用方式复用 `runner/harnesses/dsh.py`：`node .../dsh/lib/bin.js --profile headless --json --permission-mode workspace-write --approval-policy never -`，每个作业独立 `DSH_HOME`，只复制 `profiles`。
- 单学生、不并发：进程内锁，已有作业在跑时返回 409。
- 消费路径 A：成员密钥只在内存，注入子进程环境，不进作业包。
- 用量以壳自报为权威。
- max-tokens：`final.reason.kind == "max-tokens"` 时用 `--session-id` 自动续写，最多 2 次。续写后仍截断，状态为 `output_truncated`，不算成功。无产物为 `no_artifacts`，超时为 `timeout`，内核非零退出为 `kernel_failed`。续写路径只在单元测试里用模拟内核覆盖，真实 DSH 的两次演示没有触发 max-tokens。
- 提交闸：原型不开放提交，所有作业视图 `submittable=false`，页面写明“先执行 → 学生可迭代 → 再提交”。提交闸的正式实现留给 P1 骨架。

## 凭据自检（A13）

- 密钥文件权限 `0600`。
- 仓库工作树（排除 `.git`）、`/tmp/campus-wb` 下所有文件（含作业目录、服务日志）、已跟踪文件：对密钥字面量的 grep 命中数均为 0。
- 源码无硬编码密钥。

## 验证

- `python3 -m unittest tests.test_assignment_service`：7 个通过，覆盖截断后续写、持续截断不算成功、无产物不算成功、四部分与 sha256、追加回合时用量与轨迹累计、跨 owner 404、路径穿越拒绝。
- `python3 -m unittest discover -s tests`：156 个通过。
- 浏览器流程（Chromium CDP）：身份层、演示登录、真实执行、产物预览、追加第二回合，均已走通。

## 已知边界

- 只有一道作业 `A1`，Prompt 在页面编辑，不接真实选课、评分和提交。
- 作业包存本地目录，没有清理策略，也没有接 relay 发钥，密钥源是固定凭据文件。
- 执行是同步 HTTP 请求，真实 DSH 一个回合约 30 秒。
- 不改 `eval/`、`runs/`、`eval-courseware/`、`runs-courseware/`、设计文档和 ADR。
