"""Reproducible end-to-end load test for the coursework HTTP API.

Run with::

    python3 -m tests.coursework_load
    python3 -m tests.coursework_load --students 30 --workers 30 --verbose

The script starts the same temporary ``tests.support.DemoServer`` used by the
other tests, registers real student/teacher sessions, and drives only
``POST /api/coursework/<action>``. The fake upstream bundled with DemoServer is
started but never asked for a model response. No external service, credential,
real database, or live account is used. Tokens and passwords stay in memory and
are never printed or written to the report.

Every HTTP request is classified by ``(action, state)`` and checked against its
expected status set. The final report includes throughput and P50/P95/P99
latency per class plus sanitized diagnostics for unexpected responses. The
process exits non-zero when a status or business invariant fails.
"""
from __future__ import annotations

import argparse
import base64
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import json
import math
import sys
import threading
import time
from typing import Any, Callable, Iterable

import config
from tests.support import DemoServer, TEST_AUTH_VALUE

PILOT_ORG = config.PILOT_ORG["id"]
STUDENT_BASE = 2024001001
MIN_STUDENTS = 30
MAX_STUDENTS = 360
# Reserved outside the entire student range, including the double-size drill.
TEACHER_IDS = tuple(str(STUDENT_BASE + MAX_STUDENTS + i) for i in (1, 2))
EXTRA_STUDENT_ID = str(STUDENT_BASE + MAX_STUDENTS + 3)


class ScenarioError(RuntimeError):
    """A critical setup step failed; continuing would produce misleading data."""


@dataclass(frozen=True)
class Sample:
    action: str
    state: str
    expected: tuple[int, ...]
    status: int
    ok: bool
    latency_ms: float
    started: float
    finished: float
    error: str


class Metrics:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.samples: list[Sample] = []

    def record(self, action: str, state: str, expected: Iterable[int], status: int,
               latency_ms: float, started: float, finished: float, error: str = "") -> None:
        expected_tuple = tuple(sorted(set(expected)))
        sample = Sample(action, state, expected_tuple, status, status in expected_tuple,
                        latency_ms, started, finished, error)
        with self._lock:
            self.samples.append(sample)

    def unexpected(self) -> list[Sample]:
        with self._lock:
            return [sample for sample in self.samples if not sample.ok]

    def summary(self) -> dict[str, Any]:
        groups: dict[tuple[str, str], list[Sample]] = defaultdict(list)
        with self._lock:
            samples = list(self.samples)
        for sample in samples:
            groups[(sample.action, sample.state)].append(sample)
        result: dict[str, Any] = {}
        for (action, state), rows in sorted(groups.items()):
            latencies = sorted(row.latency_ms for row in rows)
            span = max(row.finished for row in rows) - min(row.started for row in rows)
            statuses: dict[str, int] = defaultdict(int)
            for row in rows:
                statuses[str(row.status)] += 1
            result[f"{action}:{state}"] = {
                "action": action, "state": state, "count": len(rows),
                "expected": list(rows[0].expected),
                "statuses": dict(sorted(statuses.items())),
                "ok": sum(1 for row in rows if row.ok),
                "failed": sum(1 for row in rows if not row.ok),
                "p50_ms": percentile(latencies, 50),
                "p95_ms": percentile(latencies, 95),
                "p99_ms": percentile(latencies, 99),
                "max_ms": round(latencies[-1], 3),
                "throughput_rps": round(len(rows) / span, 3) if span > 0 else None,
            }
        return result


class Checks:
    def __init__(self) -> None:
        self.failures: list[dict[str, str]] = []
        self._lock = threading.Lock()

    def check(self, condition: bool, label: str, detail: str = "") -> bool:
        if condition:
            return True
        with self._lock:
            if len(self.failures) < 200:
                self.failures.append({"check": label, "detail": str(detail)[:500]})
        return False

    def require(self, condition: bool, label: str, detail: str = "") -> None:
        if not self.check(condition, label, detail):
            raise ScenarioError(f"{label}: {detail}" if detail else label)


class Http:
    """Timed HTTP helper. It records status/latency, never request credentials."""

    def __init__(self, server: DemoServer, metrics: Metrics) -> None:
        self.server = server
        self.metrics = metrics

    def request(self, method: str, path: str, body: Any, token: str | None,
                action: str, state: str, expected: int | Iterable[int]) -> tuple[int, Any]:
        expected_tuple = (expected,) if isinstance(expected, int) else tuple(expected)
        started = time.perf_counter()
        status = 0
        payload: Any = None
        error = ""
        try:
            status, payload = self.server.request(method, path, body=body, token=token)
            if status not in expected_tuple:
                error = safe_error(payload)
        except Exception as exc:  # transport failure is data, not a crash
            status = 0
            payload = {"error": "transport failure"}
            error = type(exc).__name__
        finished = time.perf_counter()
        self.metrics.record(action, state, expected_tuple, status,
                            (finished - started) * 1000.0, started, finished, error)
        return status, payload

    def action(self, name: str, data: dict[str, Any], token: str | None,
               state: str | None = None, expected: int | Iterable[int] = 200) -> tuple[int, Any]:
        return self.request("POST", f"/api/coursework/{name}", data, token,
                            name, state or name, expected)

    def patch(self, path: str, body: dict[str, Any], token: str | None,
              action: str, state: str, expected: int) -> tuple[int, Any]:
        return self.request("PATCH", path, body, token, action, state, expected)


def percentile(values: list[float], pct: int) -> float:
    if not values:
        return 0.0
    rank = max(0, math.ceil(pct / 100.0 * len(values)) - 1)
    return round(values[min(rank, len(values) - 1)], 3)


def safe_error(payload: Any) -> str:
    if isinstance(payload, dict):
        message = payload.get("error")
        if message:
            return str(message)[:240]
        return "unexpected JSON payload"
    return "non-JSON response"


def run_parallel(items: list[Any], worker: Callable[[Any], Any], workers: int) -> list[Any]:
    def guarded(item: Any) -> Any:
        try:
            return worker(item)
        except Exception as exc:  # surfaced to the caller as a failed item
            return exc

    with ThreadPoolExecutor(max_workers=max(1, min(workers, len(items) or 1))) as pool:
        return list(pool.map(guarded, items))


def db_connect(server: DemoServer):
    return server.connect(role="main")


def import_accounts(server: DemoServer, platform_token: str, identities: list[str]) -> None:
    """Admit synthetic identities through the real roster import API.

    The built-in roster has only 200 members. Expanding it in application code
    would change registration policy; this fixture instead imports its own list.
    """
    with server.connect(role="main") as conn:
        existing = {row[0] for row in conn.execute(
            "SELECT student_id FROM org_memberships WHERE org_id=?", (PILOT_ORG,)).fetchall()}
    identities = [identity for identity in identities if identity not in existing]
    if not identities:
        return
    raw = ("external_ref,student_id,email,name,role,status\n" + "".join(
        f"load-{identity},{identity},,压测成员{index},org_member,active\n"
        for index, identity in enumerate(identities))).encode("utf-8")
    status, preview = server.request("POST", f"/api/orgs/{PILOT_ORG}/imports/preview",
                                     raw=raw, token=platform_token)
    if status != 200 or preview.get("counts", {}).get("accepted") != len(identities):
        raise ScenarioError(f"fixture import preview failed: HTTP {status}")
    status, result = server.post(
        f"/api/orgs/{PILOT_ORG}/imports/{preview['batchId']}/commit",
        {"requestId": "load-fixture-import"}, platform_token)
    if status != 200 or result.get("counts", {}).get("accepted") != len(identities):
        raise ScenarioError(f"fixture import commit failed: HTTP {status}")


def register_accounts(server: DemoServer, http: Http, identities: list[str], workers: int) -> dict[str, str]:
    def one(identity: str) -> tuple[str, str]:
        status, payload = http.request(
            "POST", "/api/register",
            {"mode": "student", "identity": identity, "password": TEST_AUTH_VALUE,
             "requestId": "load-reg-" + identity},
            None, "register", "account", 201)
        if status != 201 or not isinstance(payload, dict) or not payload.get("token"):
            raise ScenarioError(f"register {identity}: HTTP {status} {safe_error(payload)}")
        return identity, payload["token"]

    pairs = run_parallel(identities, one, workers)
    tokens: dict[str, str] = {}
    for item in pairs:
        if isinstance(item, Exception):
            raise ScenarioError(str(item))
        identity, token = item
        tokens[identity] = token
    return tokens


def promote_and_qualify(server: DemoServer, http: Http, platform_token: str,
                        user_id: str, label: str) -> None:
    status, payload = http.patch(
        f"/api/orgs/{PILOT_ORG}/members/{user_id}", {"role": "org_operator"},
        platform_token, "admin-role", label, 200)
    if status != 200:
        raise ScenarioError(f"{label}: role change HTTP {status} {safe_error(payload)}")
    with db_connect(server) as conn:
        conn.execute(
            "INSERT INTO teacher_qualifications(org_id,user_id,status,actor_id,updated_at) "
            "VALUES(?,?, 'active', 'load-test', ?) "
            "ON CONFLICT(org_id,user_id) DO UPDATE SET status='active',updated_at=excluded.updated_at",
            (PILOT_ORG, user_id, int(time.time())))
        conn.commit()


def package(student_index: int, version: int, marker: str) -> dict[str, Any]:
    content = f"# student {student_index} version {version} {marker}\nprint('ok')\n"
    return {
        "files": [{"name": "main.py",
                   "content_base64": base64.b64encode(content.encode("utf-8")).decode("ascii")}],
        "dialogue": [
            {"role": "user", "content": "我先检查数组边界，再运行样例。"},
            {"role": "assistant", "content": "建议补一个越界用例并核对输出。"},
        ],
        "events": [
            {"type": "edit", "path": "main.py", "content": content, "timestamp": version},
            {"type": "run", "command": "python main.py", "output": "ok", "timestamp": version},
        ],
    }


def submit_body(assignment_id: str, request_id: str, previous_id: str,
                student_index: int, version: int, marker: str) -> dict[str, Any]:
    return {"assignment_id": assignment_id, "request_id": request_id,
            "previous_id": previous_id, "package": package(student_index, version, marker)}


def publish_body(course_id: str, title: str, due_at: int,
                 targets: list[str] | None = None) -> dict[str, Any]:
    body = {"course_id": course_id, "title": title, "description": title + " 的端到端压测作业",
            "due_at": due_at, "rubric": {"criteria": ["功能", "边界"]}, "state": "published"}
    if targets is not None:
        body["targets"] = targets
    return body


def assignment_by_id(gradebook: dict[str, Any], assignment_id: str) -> dict[str, Any] | None:
    for item in gradebook.get("assignments", []):
        if item.get("assignment_id") == assignment_id:
            return item
    return None


def student_rows(gradebook: dict[str, Any], assignment_id: str) -> dict[str, dict[str, Any]]:
    item = assignment_by_id(gradebook, assignment_id) or {}
    return {row["owner_ref"]: row for row in item.get("students", [])}


def run(students: int = MIN_STUDENTS, workers: int | None = None,
        verbose: bool = False) -> dict[str, Any]:
    if students < MIN_STUDENTS:
        raise SystemExit(f"--students must be at least {MIN_STUDENTS}")
    if students > MAX_STUDENTS:
        raise SystemExit(f"--students must be at most {MAX_STUDENTS}")
    if workers is not None and workers < 1:
        raise SystemExit("--workers must be positive")
    workers = workers or students
    metrics = Metrics()
    checks = Checks()
    suite_started = time.perf_counter()

    student_ids = [str(STUDENT_BASE + i) for i in range(students)]
    all_ids = student_ids + list(TEACHER_IDS) + [EXTRA_STUDENT_ID]
    checks.require(len(set(all_ids)) == len(all_ids), "student and teacher identities do not overlap")
    with DemoServer(env_overrides={"CAMPUS_COURSEWORK_DEMO": "0", "CAMPUS_EMBED_OFFLINE": "1"}) as server:
        http = Http(server, metrics)
        platform_token = server.admin_token()
        import_accounts(server, platform_token, all_ids)
        tokens = register_accounts(server, http, all_ids, min(workers, 16))

        with db_connect(server) as conn:
            rows = conn.execute(
                "SELECT identity,owner_ref,user_id FROM students WHERE identity IN (%s)"
                % ",".join("?" for _ in all_ids), tuple(all_ids)).fetchall()
        accounts = {row["identity"]: dict(row) for row in rows}
        checks.require(len(accounts) == len(all_ids), "all accounts registered",
                       f"found {len(accounts)} of {len(all_ids)}")

        teacher_id, teacher2_id = TEACHER_IDS
        promote_and_qualify(server, http, platform_token, accounts[teacher_id]["user_id"], "teacher")
        promote_and_qualify(server, http, platform_token, accounts[teacher2_id]["user_id"], "teacher2")
        teacher_token = tokens[teacher_id]
        teacher2_token = tokens[teacher2_id]

        # Two independent teaching classes in the same organisation.
        status, course = http.action("course", {"code": "LOAD-C1", "name": "压测教学班一",
                                                "term": "2026秋"}, teacher_token,
                                     state="create", expected=200)
        checks.require(status == 200 and course.get("join_code"), "create course one",
                       f"HTTP {status} {safe_error(course)}")
        course_id = course["id"]
        join_code = course["join_code"]
        status, course2 = http.action("course", {"code": "LOAD-C2", "name": "压测教学班二",
                                                 "term": "2026秋"}, teacher2_token,
                                      state="create", expected=200)
        checks.require(status == 200 and course2.get("join_code"), "create course two",
                       f"HTTP {status} {safe_error(course2)}")
        course2_id = course2["id"]

        # Join-code lifecycle: reset invalidates the old code, close blocks entry.
        extra_token = tokens[EXTRA_STUDENT_ID]
        status, reset = http.action("join-code", {"course_id": course2_id, "mode": "reset"},
                                    teacher2_token, state="join-code-reset", expected=200)
        checks.require(status == 200 and reset.get("join_code"), "reset join code",
                       f"HTTP {status} {safe_error(reset)}")
        new_code = reset.get("join_code") if isinstance(reset, dict) else None
        status, _ = http.action("join", {"join_code": course2["join_code"]}, extra_token,
                                state="join-stale-code", expected=404)
        checks.check(status == 404, "old join code rejected", f"HTTP {status}")
        status, joined_extra = http.action("join", {"join_code": new_code}, extra_token,
                                           state="join-reset-code", expected=200)
        checks.check(status == 200 and joined_extra.get("added") == 1,
                     "new join code accepted", f"HTTP {status} {safe_error(joined_extra)}")
        status, _ = http.action("join-code", {"course_id": course2_id, "mode": "close"},
                                teacher2_token, state="join-code-close", expected=200)
        checks.check(status == 200, "close join code", f"HTTP {status}")
        status, _ = http.action("join", {"join_code": new_code}, tokens[student_ids[0]],
                                state="join-closed-code", expected=404)
        checks.check(status == 404, "closed join code rejected", f"HTTP {status}")

        # Students join concurrently, then retry the same code (deduplicated).
        join_counts = {"first": 0, "second": 0}
        join_lock = threading.Lock()

        def join_student(identity: str) -> None:
            token = tokens[identity]
            status1, payload1 = http.action("join", {"join_code": join_code}, token,
                                            state="join", expected=200)
            status2, payload2 = http.action("join", {"join_code": join_code}, token,
                                            state="join-duplicate", expected=200)
            with join_lock:
                if status1 == 200:
                    join_counts["first"] += int(payload1.get("added", 0))
                if status2 == 200:
                    join_counts["second"] += int(payload2.get("added", 0))

        run_parallel(student_ids, join_student, workers)
        checks.check(join_counts["first"] == students, "each student joined once",
                     str(join_counts))
        checks.check(join_counts["second"] == 0, "duplicate joins add nobody", str(join_counts))
        status, roster = http.action("roster", {"course_id": course_id}, teacher_token,
                                     state="roster", expected=200)
        roster_refs = {row["owner_ref"] for row in roster.get("students", [])} if isinstance(roster, dict) else set()
        expected_refs = {accounts[identity]["owner_ref"] for identity in student_ids}
        checks.check(status == 200 and roster_refs == expected_refs,
                     "roster has exactly the registered students", f"HTTP {status} count={len(roster_refs)}")

        status, pool = http.action("pool", {"course_id": course_id, "total": 1_000_000},
                                   platform_token, state="pool", expected=200)
        checks.require(status == 200, "platform pool", f"HTTP {status} {safe_error(pool)}")

        def allocate(identity: str) -> int:
            status, _payload = http.action(
                "allocate", {"course_id": course_id, "owner_ref": accounts[identity]["owner_ref"],
                             "amount": 1000}, teacher_token, state="allocate", expected=200)
            return status

        allocate_results = run_parallel(student_ids, allocate, workers)
        checks.check(all(item == 200 for item in allocate_results), "all students allocated",
                     str([item for item in allocate_results if item != 200][:5]))
        status, _ = http.action("allocate", {"course_id": course_id,
                                             "owner_ref": accounts[student_ids[0]]["owner_ref"],
                                             "amount": 1}, teacher_token,
                                state="allocate-duplicate", expected=409)
        checks.check(status == 409, "duplicate allocation rejected", f"HTTP {status}")

        due_at = int(time.time()) + 7200
        assignments: dict[str, str] = {}
        for key, title, targets in (
                ("all", "压测-全员作业", None),
                ("selected", "压测-定向作业", [accounts[i]["owner_ref"] for i in student_ids[:10]]),
                ("deleted", "压测-待删除作业", None)):
            status, payload = http.action(
                "publish", publish_body(course_id, title, due_at, targets), teacher_token,
                state="publish-" + key, expected=200)
            checks.require(status == 200 and payload.get("id"), "publish " + key,
                           f"HTTP {status} {safe_error(payload)}")
            assignments[key] = payload["id"]
        status, payload = http.action("publish", publish_body(course2_id, "压测-二班作业", due_at),
                                      teacher2_token, state="publish-other-class", expected=200)
        checks.require(status == 200 and payload.get("id"), "publish other class assignment",
                       f"HTTP {status} {safe_error(payload)}")
        other_assignment = payload["id"]

        # Progress is monotonic; stale/late writes must not rewind a newer version.
        def progress(identity: str) -> int:
            token = tokens[identity]
            index = student_ids.index(identity)
            codes = [
                http.action("progress", {"assignment_id": assignments["all"],
                                         "request_id": f"p-{index}-1", "version": 1,
                                         "stage": "started"}, token,
                            state="progress-started", expected=200)[0],
                http.action("progress", {"assignment_id": assignments["all"],
                                         "request_id": f"p-{index}-2", "version": 2,
                                         "stage": "edited"}, token,
                            state="progress-edited", expected=200)[0],
            ]
            if index < 10:
                codes.append(http.action(
                    "progress", {"assignment_id": assignments["all"],
                                 "request_id": f"p-{index}-3", "version": 3,
                                 "stage": "packed"}, token,
                    state="progress-packed", expected=200)[0])
            if index < 5:
                codes.append(http.action(
                    "progress", {"assignment_id": assignments["all"],
                                 "request_id": f"p-{index}-stale", "version": 1,
                                 "stage": "started"}, token,
                    state="progress-stale", expected=200)[0])
            return max(codes)

        progress_results = run_parallel(student_ids, progress, workers)
        checks.check(all(code == 200 for code in progress_results), "progress writes",
                     str([code for code in progress_results if code != 200][:5]))
        status, stale_view = http.action("progress-list", {"course_id": course_id, "limit": students,
                                                           "assignment_id": assignments["all"]},
                                         teacher_token, state="progress-list-stale", expected=200)
        stale_rows = {row["owner_ref"]: row for row in stale_view.get("progress", [])} \
            if isinstance(stale_view, dict) else {}
        checks.check(status == 200 and len(stale_rows) == students,
                     "progress covers all learners", f"rows={len(stale_rows)}")
        for index, identity in enumerate(student_ids):
            row = stale_rows.get(accounts[identity]["owner_ref"], {})
            expected = (3, "packed") if index < 10 else (2, "edited")
            checks.check((row.get("version"), row.get("stage")) == expected,
                         "stale progress does not rewind", f"student index {index}")
        status, _ = http.action("progress", {"assignment_id": assignments["deleted"],
                                             "request_id": "p-deleted-source", "version": 1,
                                             "stage": "started"}, tokens[student_ids[2]],
                                state="progress-on-deletable", expected=200)
        checks.check(status == 200, "progress on later-deleted assignment", f"HTTP {status}")

        # QA is named for teachers and self-only for students.
        def qa(identity: str) -> int:
            index = student_ids.index(identity)
            return http.action(
                "qa-log", {"course_id": course_id, "request_id": f"qa-{index}",
                           "question": f"指针越界怎么定位 {index}",
                           "answer_summary": "先用边界用例和调试器核对下标。",
                           "knowledge_point": ("数组边界", "内存释放", "调试方法")[index % 3]},
                tokens[identity], state="qa-log", expected=200)[0]

        qa_results = run_parallel(student_ids, qa, workers)
        checks.check(all(code == 200 for code in qa_results), "qa logs written",
                     str([code for code in qa_results if code != 200][:5]))
        for index, identity in enumerate(student_ids[:15]):
            http.action("qa-log", {"course_id": course_id, "request_id": f"qa-{index}",
                                   "question": f"指针越界怎么定位 {index}",
                                   "answer_summary": "先用边界用例和调试器核对下标。",
                                   "knowledge_point": ("数组边界", "内存释放", "调试方法")[index % 3]},
                        tokens[identity], state="qa-log-replay", expected=200)
        status, teacher_logs = http.action("qa-logs", {"course_id": course_id, "limit": students},
                                           teacher_token, state="qa-logs-teacher", expected=200)
        checks.check(status == 200 and teacher_logs.get("viewer") == "teacher"
                     and len(teacher_logs.get("logs", [])) == students
                     and all(row.get("display_name") for row in teacher_logs.get("logs", [])),
                     "teacher sees every named QA log",
                     f"HTTP {status} count={len(teacher_logs.get('logs', [])) if isinstance(teacher_logs, dict) else -1}")
        status, own_logs = http.action("qa-logs", {"course_id": course_id},
                                       tokens[student_ids[0]], state="qa-logs-student", expected=200)
        checks.check(status == 200 and own_logs.get("viewer") == "student"
                     and len(own_logs.get("logs", [])) == 1,
                     "student sees only own QA log", f"HTTP {status}")
        status, learner = http.action("learning", {"course_id": course_id}, teacher_token,
                                      state="learning-teacher", expected=200)
        checks.check(status == 200 and len(learner.get("students", [])) == students
                     and learner.get("advisory") is True,
                     "teacher learning summary covers every student", f"HTTP {status}")
        status, self_learner = http.action("learning", {"course_id": course_id},
                                           tokens[student_ids[0]], state="learning-student", expected=200)
        owner0 = accounts[student_ids[0]]["owner_ref"]
        checks.check(status == 200 and "students" not in self_learner
                     and self_learner.get("self", {}).get("owner_ref") == owner0,
                     "student learning summary is self-only", f"HTTP {status}")
        status, _ = http.action("qa-log", {"course_id": course_id, "request_id": "qa-teacher",
                                           "question": "x", "answer_summary": "y",
                                           "knowledge_point": "z"}, teacher_token,
                                state="qa-log-teacher-denied", expected=403)
        checks.check(status == 403, "teacher cannot write student QA", f"HTTP {status}")
        status, _ = http.action("qa-log", {"course_id": course2_id, "request_id": "qa-cross",
                                           "question": "x", "answer_summary": "y",
                                           "knowledge_point": "z"}, tokens[student_ids[0]],
                                state="qa-log-cross-class", expected=403)
        checks.check(status == 403, "student cannot QA in another class", f"HTTP {status}")

        # Usage is booked once per request_id; overage is recorded, never auto-transferred.
        def usage(identity: str) -> int:
            index = student_ids.index(identity)
            token = tokens[identity]
            qa_body = {"course_id": course_id, "request_id": f"use-qa-{index}", "kind": "qa",
                       "input_tokens": 10, "output_tokens": 5}
            asg_body = {"course_id": course_id, "request_id": f"use-asg-{index}",
                        "kind": "assignment", "assignment_id": assignments["all"],
                        "input_tokens": 20, "output_tokens": 10}
            codes = [
                http.action("usage", qa_body, token, state="usage-qa", expected=200)[0],
                http.action("usage", qa_body, token, state="usage-qa-replay", expected=200)[0],
                http.action("usage", asg_body, token, state="usage-assignment", expected=200)[0],
                http.action("usage", asg_body, token, state="usage-assignment-replay", expected=200)[0],
            ]
            return max(codes)

        usage_results = run_parallel(student_ids, usage, workers)
        checks.check(all(code == 200 for code in usage_results), "usage writes",
                     str([code for code in usage_results if code != 200][:5]))
        concurrent_body = {"course_id": course_id, "request_id": "use-qa-concurrent", "kind": "qa",
                           "input_tokens": 7, "output_tokens": 3}

        def one_usage(_: int) -> tuple[int, Any]:
            status, payload = http.action("usage", concurrent_body, tokens[student_ids[0]],
                                          state="usage-concurrent", expected=200)
            return status, payload.get("duplicate") if isinstance(payload, dict) else None

        concurrent_usage = run_parallel(list(range(5)), one_usage, 5)
        duplicate_flags = [item[1] for item in concurrent_usage
                           if isinstance(item, tuple) and item[0] == 200]
        checks.check(len(duplicate_flags) == 5 and duplicate_flags.count(False) == 1
                     and duplicate_flags.count(True) == 4,
                     "concurrent identical usage books once", str(duplicate_flags))
        status, over = http.action("usage", {"course_id": course_id, "request_id": "use-overage",
                                             "kind": "qa", "input_tokens": 1500, "output_tokens": 0},
                                   tokens[student_ids[-1]], state="usage-overage", expected=200)
        checks.check(status == 200 and over.get("personal", {}).get("remaining") < 0,
                     "overage recorded without auto-transfer",
                     f"HTTP {status} remaining={over.get('personal', {}).get('remaining') if isinstance(over, dict) else None}")
        status, _ = http.action("usage", {"course_id": course_id, "request_id": "use-qa-0",
                                          "kind": "assignment", "assignment_id": assignments["all"],
                                          "input_tokens": 1, "output_tokens": 1},
                                tokens[student_ids[0]], state="usage-request-reuse-conflict", expected=409)
        checks.check(status == 409, "request_id cannot change usage kind", f"HTTP {status}")

        # 55 for student 0; 45 for everyone else; 1545 for the last student.
        expected_used = {identity: 45 for identity in student_ids}
        expected_used[student_ids[0]] = 55
        expected_used[student_ids[-1]] = 1545
        status, exhausted_budget = http.action("budget", {"course_id": course_id},
                                               tokens[student_ids[-1]], state="budget-exhausted", expected=200)
        checks.check(status == 200 and exhausted_budget.get("personal", {}).get("remaining", 0) < 0,
                     "exhausted student budget is negative", f"HTTP {status}")
        status, normal_budget = http.action("budget", {"course_id": course_id},
                                            tokens[student_ids[0]], state="budget-normal", expected=200)
        checks.check(status == 200 and normal_budget.get("personal", {}).get("used") == 55,
                     "student budget aggregates without duplicates", f"HTTP {status}")
        status, class_budget = http.action("budget", {"course_id": course_id}, teacher_token,
                                           state="budget-teacher", expected=200)
        class_used = class_budget.get("class", {}).get("used") if isinstance(class_budget, dict) else None
        checks.check(status == 200 and class_used == sum(expected_used.values())
                     and len(class_budget.get("members", [])) == students,
                     "class usage equals per-student detail", f"HTTP {status} used={class_used}")
        status, _ = http.action("preflight", {"course_id": course_id, "kind": "qa"},
                                tokens[student_ids[0]], state="preflight-ok", expected=200)
        checks.check(status == 200, "budgeted preflight succeeds", f"HTTP {status}")
        status, _ = http.action("preflight", {"course_id": course_id, "kind": "qa"},
                                tokens[student_ids[-1]], state="preflight-exhausted", expected=409)
        checks.check(status == 409, "exhausted preflight is denied", f"HTTP {status}")

        # Explicit submissions: 30 in parallel, then replay/conflict/authorization.
        status, early_receipt = http.action("receipt", {"assignment_id": assignments["all"],
                                                        "request_id": "sub-0-v1"},
                                            tokens[student_ids[0]], state="receipt-absent", expected=200)
        checks.check(status == 200 and early_receipt.get("received") is False,
                     "receipt is absent before submit", f"HTTP {status}")
        status, _ = http.action("submit", submit_body(assignments["all"], "teacher-submit", "", 0, 1, "t"),
                                teacher_token, state="submit-teacher-denied", expected=403)
        checks.check(status == 403, "teacher cannot submit as a student", f"HTTP {status}")

        def submit(identity: str) -> tuple[int, int, dict[str, Any], Any, Any, Any]:
            index = student_ids.index(identity)
            body = submit_body(assignments["all"], f"sub-{index}-v1", "", index, 1, "initial")
            status, payload = http.action("submit", body, tokens[identity], state="submit", expected=200)
            submission = payload.get("submission", {}) if isinstance(payload, dict) else {}
            return index, status, body, payload, submission.get("attempt_id"), submission.get("owner_ref")

        submit_results = run_parallel(student_ids, submit, workers)
        attempts: dict[str, str] = {}
        submit_bodies: dict[str, dict[str, Any]] = {}
        for item in submit_results:
            if isinstance(item, Exception):
                checks.check(False, "parallel submit transport", str(item))
                continue
            index, status, body, payload, attempt_id, response_owner = item
            identity = student_ids[index]
            owner_ref = accounts[identity]["owner_ref"]
            checks.check(status == 200 and payload.get("received") is True
                         and payload.get("replayed") is False and attempt_id
                         and response_owner == owner_ref,
                         "submit accepted for " + identity, f"HTTP {status} {safe_error(payload)}")
            if attempt_id:
                attempts[owner_ref] = attempt_id
                submit_bodies[owner_ref] = body
        checks.check(len(attempts) == students, "all students have a current submission",
                     f"count={len(attempts)}")

        for identity in student_ids[:8]:
            owner_ref = accounts[identity]["owner_ref"]
            index = student_ids.index(identity)
            status, replay = http.action("submit", submit_bodies[owner_ref], tokens[identity],
                                         state="submit-replay", expected=200)
            checks.check(status == 200 and replay.get("replayed") is True
                         and replay.get("submission", {}).get("attempt_id") == attempts[owner_ref],
                         "submit replay returns the same receipt", f"HTTP {status}")
            changed = submit_body(assignments["all"], f"sub-{index}-v1", "", index, 1, "changed")
            status, _ = http.action("submit", changed, tokens[identity],
                                    state="submit-conflict", expected=409)
            checks.check(status == 409, "same request with changed payload conflicts", f"HTTP {status}")

        status, receipt = http.action("receipt", {"assignment_id": assignments["all"],
                                                  "request_id": "sub-0-v1"},
                                      tokens[student_ids[0]], state="receipt-present", expected=200)
        checks.check(status == 200 and receipt.get("received") is True
                     and receipt.get("submission", {}).get("attempt_id") == attempts[owner0],
                     "receipt matches the successful submission", f"HTTP {status}")
        status, own_submissions = http.action("submissions", {"assignment_id": assignments["all"]},
                                              tokens[student_ids[0]], state="submissions-student", expected=200)
        checks.check(status == 200 and len(own_submissions.get("submissions", [])) == 1
                     and own_submissions["submissions"][0]["owner_ref"] == owner0,
                     "student sees only own submission", f"HTTP {status}")
        status, all_submissions = http.action("submissions", {"assignment_id": assignments["all"]},
                                              teacher_token, state="submissions-teacher", expected=200)
        checks.check(status == 200 and len(all_submissions.get("submissions", [])) == students,
                     "teacher sees every current submission", f"HTTP {status}")
        status, packaged = http.action("submissions", {"assignment_id": assignments["all"],
                                                       "attempt_id": attempts[owner0],
                                                       "include_package": True},
                                       teacher_token, state="submissions-package", expected=200)
        packaged_text = json.dumps(packaged, ensure_ascii=False) if isinstance(packaged, dict) else ""
        checks.check(status == 200 and "bundle_path" not in packaged_text
                     and "teaching-submissions" not in packaged_text,
                     "submission response never exposes storage paths", f"HTTP {status}")

        # Selected audience: only the ten targeted students may submit, appear, or count.
        for identity in student_ids[:10]:
            index = student_ids.index(identity)
            http.action("submit", submit_body(assignments["selected"], f"sub-sel-{index}", "",
                                              index, 1, "selected"), tokens[identity],
                        state="submit-selected", expected=200)
        for identity in student_ids[10:15]:
            index = student_ids.index(identity)
            status, _ = http.action("submit", submit_body(assignments["selected"], f"sub-nosel-{index}", "",
                                                          index, 1, "selected"), tokens[identity],
                                    state="submit-selected-denied", expected=404)
            checks.check(status == 404, "untargeted student cannot submit selected task", f"HTTP {status}")
        status, selected_book = http.action("gradebook", {"course_id": course_id}, teacher_token,
                                            state="gradebook-selected", expected=200)
        selected_item = assignment_by_id(selected_book, assignments["selected"]) if status == 200 else None
        checks.check(status == 200 and selected_item is not None
                     and selected_item.get("expected_count") == 10
                     and selected_item.get("submitted_count") == 10,
                     "selected assignment counts only ten targets",
                     f"HTTP {status} item={selected_item}")
        status, excluded_book = http.action("gradebook", {"course_id": course_id},
                                            tokens[student_ids[10]], state="gradebook-untargeted", expected=200)
        excluded_item = assignment_by_id(excluded_book, assignments["selected"]) if status == 200 else None
        checks.check(status == 200 and excluded_item is None,
                     "untargeted student is not counted missing/zero", f"HTTP {status}")

        # Reward pays once even under concurrent retries and after quota exhaustion.
        def reward(_: int) -> tuple[int, Any]:
            status, payload = http.action("reward", {"assignment_id": assignments["all"]},
                                          tokens[student_ids[0]], state="reward-concurrent", expected=200)
            return status, payload.get("duplicate") if isinstance(payload, dict) else None

        reward_calls = run_parallel(list(range(5)), reward, 5)
        reward_flags = [item[1] for item in reward_calls if isinstance(item, tuple) and item[0] == 200]
        checks.check(len(reward_flags) == 5 and reward_flags.count(False) == 1
                     and reward_flags.count(True) == 4,
                     "concurrent reward pays once", str(reward_flags))
        with db_connect(server) as conn:
            reward_count = conn.execute(
                "SELECT COUNT(*) FROM teaching_rewards WHERE assignment_id=? AND owner_ref=?",
                (assignments["all"], owner0)).fetchone()[0]
            ledger_count = conn.execute(
                "SELECT COUNT(*) FROM ledger WHERE owner_ref=? AND kind='reward'", (owner0,)).fetchone()[0]
        checks.check(reward_count == 1 and ledger_count == 1,
                     "reward ledger has one row", f"reward={reward_count} ledger={ledger_count}")
        status, exhausted_reward = http.action("reward", {"assignment_id": assignments["all"]},
                                               tokens[student_ids[-1]], state="reward-over-budget", expected=200)
        checks.check(status == 200 and exhausted_reward.get("rewarded") is True,
                     "exhausted student can still claim a submitted reward", f"HTTP {status}")

        # Suggestions: 27 routine (one zero), two review, one failed. Batch confirms routine only.
        suggestion_state: dict[str, tuple[str, float | None]] = {}
        for index, identity in enumerate(student_ids):
            owner = accounts[identity]["owner_ref"]
            if index == 3:
                suggestion_state[owner] = ("failed", None)
            elif index == 4:
                suggestion_state[owner] = ("review", 90)
            elif index == 5:
                suggestion_state[owner] = ("review", 0)
            elif index == 2:
                suggestion_state[owner] = ("routine", 0)
            else:
                suggestion_state[owner] = ("routine", 80)

        def suggest(identity: str) -> int:
            owner = accounts[identity]["owner_ref"]
            state, score = suggestion_state[owner]
            body = {"attempt_id": attempts[owner], "state": state, "score": score,
                    "feedback": "压测建议"}
            return http.action("suggest", body, teacher_token, state="suggest-" + state, expected=200)[0]

        suggest_results = run_parallel(student_ids, suggest, workers)
        checks.check(all(code == 200 for code in suggest_results), "all suggestions stored",
                     str([code for code in suggest_results if code != 200][:5]))
        status, batch = http.action("grade-batch", {"assignment_id": assignments["all"]},
                                    teacher_token, state="grade-batch", expected=200)
        confirmed = batch.get("confirmed", []) if isinstance(batch, dict) else []
        skipped = batch.get("skipped", []) if isinstance(batch, dict) else []
        checks.check(status == 200 and len(confirmed) == students - 3 and len(skipped) == 3
                     and {row.get("reason") for row in skipped} == {"failed", "review"},
                     "batch confirms every routine suggestion",
                     f"HTTP {status} {len(confirmed)}/{len(skipped)}")
        checks.check(any(row.get("final_score") == 0 for row in confirmed),
                     "zero is preserved as a valid confirmed score", "no zero score")

        status, _ = http.action("grade", {"attempt_id": attempts[accounts[student_ids[3]]["owner_ref"]],
                                          "score": 65, "feedback": "人工复核"},
                                teacher_token, state="grade-resolve-failed", expected=200)
        checks.check(status == 200, "manual grade resolves failed suggestion", f"HTTP {status}")
        status, _ = http.action("grade", {"attempt_id": attempts[accounts[student_ids[4]]["owner_ref"]],
                                          "score": 88, "feedback": "人工确认"},
                                teacher_token, state="grade-resolve-review", expected=200)
        checks.check(status == 200, "manual grade resolves review suggestion", f"HTTP {status}")
        status, skipped_suggest = http.action(
            "suggest", {"attempt_id": attempts[accounts[student_ids[2]]["owner_ref"]],
                        "state": "routine", "score": 99},
            teacher_token, state="suggest-confirmed-skip", expected=200)
        checks.check(status == 200 and skipped_suggest.get("skipped") is True,
                     "suggestion cannot overwrite confirmed grade", f"HTTP {status}")
        status, same_grade = http.action(
            "grade", {"attempt_id": attempts[accounts[student_ids[2]]["owner_ref"]], "score": 0},
            teacher_token, state="grade-identical", expected=200)
        checks.check(status == 200 and same_grade.get("submission", {}).get("final_score") == 0,
                     "identical confirmed score is idempotent", f"HTTP {status}")
        status, _ = http.action("grade", {"attempt_id": attempts[accounts[student_ids[2]]["owner_ref"]],
                                          "score": 50}, teacher_token,
                                state="grade-overwrite-denied", expected=409)
        checks.check(status == 409, "confirmed score cannot be overwritten", f"HTTP {status}")
        status, _ = http.action("grade", {"attempt_id": attempts[owner0], "score": 90},
                                tokens[student_ids[0]], state="grade-student-denied", expected=403)
        checks.check(status == 403, "student cannot grade", f"HTTP {status}")
        status, _ = http.action("suggest", {"attempt_id": attempts[owner0], "state": "routine",
                                            "score": 90}, tokens[student_ids[0]],
                                state="suggest-student-denied", expected=403)
        checks.check(status == 403, "student cannot suggest scores", f"HTTP {status}")

        # Return then resubmit: deadline unchanged, old score archived, new version ungraded.
        status, bootstrap_before = http.action("bootstrap", {}, teacher_token,
                                               state="bootstrap-before-return", expected=200)
        before_due = None
        for task in bootstrap_before.get("assignments", []) if isinstance(bootstrap_before, dict) else []:
            if task.get("id") == assignments["all"]:
                before_due = task.get("due_at")
        old_attempt0 = attempts[owner0]
        status, returned = http.action("return", {"attempt_id": old_attempt0, "reason": "请重交"},
                                       teacher_token, state="return", expected=200)
        checks.check(status == 200 and returned.get("submission", {}).get("returned_at"),
                     "teacher returns a confirmed submission", f"HTTP {status}")
        status, bootstrap_after = http.action("bootstrap", {}, teacher_token,
                                              state="bootstrap-after-return", expected=200)
        after_due = None
        for task in bootstrap_after.get("assignments", []) if isinstance(bootstrap_after, dict) else []:
            if task.get("id") == assignments["all"]:
                after_due = task.get("due_at")
        checks.check(before_due == after_due, "return does not extend the deadline",
                     f"{before_due} != {after_due}")
        status, resubmit = http.action("submit", submit_body(assignments["all"], "sub-0-v2", old_attempt0,
                                                             0, 2, "resubmit"), tokens[student_ids[0]],
                                       state="submit-after-return", expected=200)
        new_attempt0 = resubmit.get("submission", {}).get("attempt_id") if isinstance(resubmit, dict) else None
        checks.check(status == 200 and new_attempt0 and new_attempt0 != old_attempt0,
                     "student resubmits after return", f"HTTP {status}")
        status, _ = http.action("grade", {"attempt_id": old_attempt0, "score": 70},
                                teacher_token, state="grade-stale-attempt", expected=409)
        checks.check(status == 409, "old version cannot be graded after replacement", f"HTTP {status}")

        # Return and resubmit race on the same current version.
        owner1 = accounts[student_ids[1]]["owner_ref"]
        old_attempt1 = attempts[owner1]
        barrier = threading.Barrier(2)
        race_payload: dict[str, Any] = {}

        def race_return() -> None:
            barrier.wait(timeout=10)
            status, payload = http.action("return", {"attempt_id": old_attempt1, "reason": "并发退回"},
                                          teacher_token, state="race-return", expected=(200, 409))
            race_payload["return"] = (status, payload)

        def race_submit() -> None:
            barrier.wait(timeout=10)
            status, payload = http.action("submit", submit_body(assignments["all"], "sub-1-race",
                                                                 old_attempt1, 1, 2, "race"),
                                          tokens[student_ids[1]], state="race-submit", expected=(200, 409))
            race_payload["submit"] = (status, payload)

        race_results = run_parallel([0, 1], lambda item: race_return() if item == 0 else race_submit(), 2)
        checks.check(all(not isinstance(item, Exception) for item in race_results),
                     "return/submit race executes", str(race_results))
        return_status = race_payload.get("return", (0, {}))[0]
        submit_status = race_payload.get("submit", (0, {}))[0]
        checks.check(return_status in (200, 409) and submit_status in (200, 409)
                     and (return_status == 200 or submit_status == 200),
                     "race leaves at least one successful side",
                     f"return={return_status} submit={submit_status}")
        if submit_status != 200:
            status, retry = http.action("submit", submit_body(assignments["all"], "sub-1-race",
                                                               old_attempt1, 1, 2, "race"),
                                        tokens[student_ids[1]], state="race-submit-retry", expected=200)
            checks.check(status == 200, "submit retried after concurrent return", f"HTTP {status}")
            new_attempt1 = retry.get("submission", {}).get("attempt_id") if isinstance(retry, dict) else None
        else:
            new_attempt1 = race_payload["submit"][1].get("submission", {}).get("attempt_id")
        checks.check(bool(new_attempt1) and new_attempt1 != old_attempt1,
                     "race leaves a new current version", str(new_attempt1))

        status, final_book = http.action("gradebook", {"course_id": course_id}, teacher_token,
                                         state="gradebook-final", expected=200)
        final_rows = student_rows(final_book, assignments["all"]) if status == 200 else {}
        expected_scores = {accounts[identity]["owner_ref"]: 80 for identity in student_ids}
        expected_scores[accounts[student_ids[2]]["owner_ref"]] = 0
        expected_scores[accounts[student_ids[3]]["owner_ref"]] = 65
        expected_scores[accounts[student_ids[4]]["owner_ref"]] = 88
        expected_scores[owner0] = None
        expected_scores[owner1] = None
        expected_scores[accounts[student_ids[5]]["owner_ref"]] = None
        score_mismatch = {
            owner: (row.get("final_score"), expected_scores.get(owner))
            for owner, row in final_rows.items() if row.get("final_score") != expected_scores.get(owner)
        }
        confirmed_count = sum(1 for row in final_rows.values() if row.get("final_score") is not None)
        checks.check(status == 200 and len(final_rows) == students and confirmed_count == students - 3
                     and not score_mismatch,
                     "gradebook keeps current versions and confirmed scores",
                     f"HTTP {status} rows={len(final_rows)} confirmed={confirmed_count} mismatch={score_mismatch}")
        checks.check(final_rows.get(owner0, {}).get("attempt_id") == new_attempt0
                     and final_rows.get(owner1, {}).get("attempt_id") == new_attempt1,
                     "gradebook points at new versions", f"{new_attempt0}/{new_attempt1}")
        checks.check(final_rows.get(owner0, {}).get("final_score") is None,
                     "new version has no inherited old score", str(final_rows.get(owner0)))
        status, history = http.action("submissions", {"assignment_id": assignments["all"], "history": True},
                                      teacher_token, state="submissions-history", expected=200)
        history_rows = history.get("submissions", []) if isinstance(history, dict) else []
        old0 = next((row for row in history_rows if row.get("attempt_id") == old_attempt0), {})
        checks.check(status == 200 and old0.get("final_score") == 80 and old0.get("returned_at"),
                     "old version keeps its score and return reason", f"HTTP {status}")

        # Delete a published assignment; every listing/statistics view stays consistent.
        status, _ = http.action("delete", {"assignment_id": assignments["deleted"], "confirm": True},
                                teacher_token, state="delete", expected=200)
        checks.check(status == 200, "delete assignment", f"HTTP {status}")
        status, _ = http.action("delete", {"assignment_id": assignments["deleted"], "confirm": True},
                                teacher_token, state="delete-again", expected=404)
        checks.check(status == 404, "deleted assignment cannot be deleted twice", f"HTTP {status}")
        status, _ = http.action("submissions", {"assignment_id": assignments["deleted"]}, teacher_token,
                                state="submissions-deleted", expected=404)
        checks.check(status == 404, "deleted assignment submissions are gone", f"HTTP {status}")
        status, _ = http.action("submit", submit_body(assignments["deleted"], "sub-deleted", "", 3, 1, "x"),
                                tokens[student_ids[3]], state="submit-deleted", expected=404)
        checks.check(status == 404, "deleted assignment cannot be submitted", f"HTTP {status}")
        status, deleted_book = http.action("gradebook", {"course_id": course_id}, teacher_token,
                                           state="gradebook-after-delete", expected=200)
        checks.check(status == 200 and assignment_by_id(deleted_book, assignments["deleted"]) is None,
                     "deleted assignment disappears from gradebook", f"HTTP {status}")
        status, progress_list = http.action("progress-list", {"course_id": course_id}, teacher_token,
                                            state="progress-list-after-delete", expected=200)
        checks.check(status == 200 and all(row.get("assignment_id") != assignments["deleted"]
                                           for row in progress_list.get("progress", [])),
                     "deleted assignment disappears from progress", f"HTTP {status}")
        status, learning_after_delete = http.action("learning", {"course_id": course_id}, teacher_token,
                                                    state="learning-after-delete", expected=200)
        checks.check(status == 200 and all(row.get("assignment_id") != assignments["deleted"]
                                           for row in learning_after_delete.get("assignments", [])),
                     "deleted assignment disappears from learning", f"HTTP {status}")
        status, bootstrap_deleted = http.action("bootstrap", {}, teacher_token,
                                                state="bootstrap-after-delete", expected=200)
        checks.check(status == 200 and all(task.get("id") != assignments["deleted"]
                                           for task in bootstrap_deleted.get("assignments", [])),
                     "deleted assignment disappears from bootstrap", f"HTTP {status}")

        # Cross-class and invalid-session boundaries.
        status, _ = http.action("gradebook", {"course_id": course2_id}, teacher_token,
                                state="cross-class-teacher", expected=403)
        checks.check(status == 403, "teacher cannot read another teacher's class", f"HTTP {status}")
        status, _ = http.action("gradebook", {"course_id": course2_id}, tokens[student_ids[0]],
                                state="cross-class-student", expected=403)
        checks.check(status == 403, "student cannot read another class", f"HTTP {status}")
        status, _ = http.action("submit", submit_body(other_assignment, "sub-cross", "", 0, 1, "x"),
                                tokens[student_ids[0]], state="cross-class-submit", expected=403)
        checks.check(status == 403, "student cannot submit another class assignment", f"HTTP {status}")
        status, other_book = http.action("gradebook", {"course_id": course2_id}, teacher2_token,
                                         state="gradebook-other-teacher", expected=200)
        other_item = assignment_by_id(other_book, other_assignment) if status == 200 else None
        checks.check(status == 200 and other_item is not None and other_item.get("expected_count") == 1,
                     "other teacher sees only their own class", f"HTTP {status}")
        status, _ = http.action("gradebook", {"course_id": course_id}, "invalid-session",
                                state="invalid-session", expected=401)
        checks.check(status == 401, "invalid session is rejected", f"HTTP {status}")

        # Archive: reads keep working; every write path is rejected.
        status, _ = http.action("archive", {"course_id": course_id}, teacher_token,
                                state="archive", expected=200)
        checks.check(status == 200, "archive course", f"HTTP {status}")
        status, _ = http.action("archive", {"course_id": course_id}, teacher_token,
                                state="archive-again", expected=409)
        checks.check(status == 409, "repeated archive is rejected", f"HTTP {status}")
        status, archived_bootstrap = http.action("bootstrap", {}, teacher_token,
                                                 state="bootstrap-archived", expected=200)
        archived_flag = next((row.get("archived") for row in archived_bootstrap.get("courses", [])
                              if row.get("id") == course_id), None) if status == 200 else None
        checks.check(status == 200 and bool(archived_flag),
                     "bootstrap marks the class archived", f"HTTP {status} archived={archived_flag}")

        archived_writes = [
            ("submit", submit_body(assignments["all"], "sub-archive", new_attempt0, 0, 3, "archived"),
             tokens[student_ids[0]], "archive-submit-denied"),
            ("progress", {"assignment_id": assignments["all"], "request_id": "p-archive",
                          "version": 4, "stage": "started"}, tokens[student_ids[0]],
             "archive-progress-denied"),
            ("qa-log", {"course_id": course_id, "request_id": "qa-archive", "question": "x",
                        "answer_summary": "y", "knowledge_point": "z"}, tokens[student_ids[0]],
             "archive-qa-denied"),
            ("usage", {"course_id": course_id, "request_id": "use-archive", "kind": "qa",
                       "input_tokens": 1, "output_tokens": 1}, tokens[student_ids[0]],
             "archive-usage-denied"),
            ("reward", {"assignment_id": assignments["all"]}, tokens[student_ids[0]],
             "archive-reward-denied"),
            ("publish", publish_body(course_id, "压测-归档后发布", due_at), teacher_token,
             "archive-publish-denied"),
            ("delete", {"assignment_id": assignments["all"], "confirm": True}, teacher_token,
             "archive-delete-denied"),
            ("join", {"join_code": join_code}, tokens[student_ids[0]], "archive-join-denied"),
            ("allocate", {"course_id": course_id, "owner_ref": owner0, "amount": 1}, teacher_token,
             "archive-allocate-denied"),
        ]
        for action, body, token, state in archived_writes:
            expected = 404 if action == "join" else 409
            status, _ = http.action(action, body, token, state=state, expected=expected)
            checks.check(status == expected, state, f"HTTP {status}")
        status, _ = http.action("pool", {"course_id": course_id, "total": 1_000_001},
                                platform_token, state="archive-pool-denied", expected=409)
        checks.check(status == 409, "platform cannot top up an archived class", f"HTTP {status}")

        read_checks = [
            ("gradebook", {"course_id": course_id}, teacher_token, "archive-gradebook-read"),
            ("submissions", {"assignment_id": assignments["all"]}, teacher_token, "archive-submissions-read"),
            ("receipt", {"assignment_id": assignments["all"], "request_id": "sub-0-v2"},
             tokens[student_ids[0]], "archive-receipt-read"),
            ("learning", {"course_id": course_id}, teacher_token, "archive-learning-read"),
            ("qa-logs", {"course_id": course_id}, teacher_token, "archive-qa-logs-read"),
            ("budget", {"course_id": course_id}, teacher_token, "archive-budget-read"),
            ("bootstrap", {}, teacher_token, "archive-bootstrap-read"),
        ]
        for action, body, token, state in read_checks:
            status, _ = http.action(action, body, token, state=state, expected=200)
            checks.check(status == 200, state, f"HTTP {status}")
        status, archived_book = http.action("gradebook", {"course_id": course_id}, teacher_token,
                                            state="archive-final-gradebook", expected=200)
        archived_item = assignment_by_id(archived_book, assignments["all"]) if status == 200 else None
        checks.check(status == 200 and archived_item is not None
                     and archived_item.get("expected_count") == students
                     and archived_item.get("submitted_count") == students,
                     "archived class still reports the same gradebook counts",
                     f"HTTP {status} item={archived_item}")

        # Database-level invariants not exposed directly by the API.
        with db_connect(server) as conn:
            kind_rows = conn.execute(
                "SELECT kind, SUM(input_tokens+output_tokens) AS total FROM teaching_usage_events "
                "WHERE course_id=? GROUP BY kind ORDER BY kind", (course_id,)).fetchall()
            kind_totals = {row["kind"]: int(row["total"]) for row in kind_rows}
            submission_rows = conn.execute(
                "SELECT COUNT(*) FROM assignment_attempts a JOIN assignment_bundles b ON b.attempt_id=a.id "
                "WHERE a.assignment_id=?", (assignments["all"],)).fetchone()[0]
        checks.check(kind_totals.get("qa") == 15 * students + 1510
                     and kind_totals.get("assignment") == 30 * students,
                     "usage is separated by kind and deduplicated", str(kind_totals))
        checks.check(submission_rows == students + 2,
                     "two retakes add exactly two historical attempt rows", f"rows={submission_rows}")

        elapsed = time.perf_counter() - suite_started
        unexpected = metrics.unexpected()
        report = {
            "config": {"students": students, "workers": workers, "temporary_database": True,
                       "backend": "postgresql" if server.dsns[0] else "sqlite",
                       "fake_upstream_only": True, "model_calls": 0},
            "elapsed_seconds": round(elapsed, 3),
            "requests": len(metrics.samples),
            "unexpected_statuses": len(unexpected),
            "check_failures": len(checks.failures),
            "summary": metrics.summary(),
            "failures": checks.failures,
            "status_failures": [
                {"action": row.action, "state": row.state, "status": row.status,
                 "expected": list(row.expected), "error": row.error}
                for row in unexpected[:50]
            ],
        }
        if verbose:
            print_report(report)
        return report


def print_report(report: dict[str, Any]) -> None:
    print("== coursework load report ==")
    print(f"students={report['config']['students']} workers={report['config']['workers']} "
          f"requests={report['requests']} elapsed={report['elapsed_seconds']}s")
    print(f"unexpected_statuses={report['unexpected_statuses']} check_failures={report['check_failures']}")
    print("action:state  n  ok/expected  p50  p95  p99  max  rps  statuses")
    for item in report["summary"].values():
        expected = "|".join(str(value) for value in item["expected"])
        statuses = ",".join(f"{key}:{value}" for key, value in item["statuses"].items())
        print(f"{item['action']}:{item['state']}  {item['count']}  {item['ok']}/{expected}  "
              f"{item['p50_ms']:.1f}  {item['p95_ms']:.1f}  {item['p99_ms']:.1f}  "
              f"{item['max_ms']:.1f}  {item['throughput_rps']}  {statuses}")
    if report["status_failures"]:
        print("-- unexpected statuses --")
        for row in report["status_failures"]:
            print(f"{row['action']}:{row['state']} status={row['status']} "
                  f"expected={row['expected']} error={row['error']}")
    if report["failures"]:
        print("-- invariant failures --")
        for row in report["failures"][:30]:
            print(f"{row['check']}: {row['detail']}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run the coursework HTTP load test.")
    parser.add_argument("--students", type=int, default=MIN_STUDENTS,
                        help=f"student count (default {MIN_STUDENTS}, max {MAX_STUDENTS})")
    parser.add_argument("--workers", type=int, default=None,
                        help="parallel workers (default: one per student)")
    parser.add_argument("--verbose", action="store_true", help="print the per-action report")
    parser.add_argument("--json", action="store_true", help="print the complete JSON report")
    args = parser.parse_args(argv)
    try:
        report = run(args.students, args.workers, args.verbose)
    except Exception as exc:
        print(f"load test aborted: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["unexpected_statuses"] == 0 and report["check_failures"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
