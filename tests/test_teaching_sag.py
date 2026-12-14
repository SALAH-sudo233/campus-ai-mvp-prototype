"""Offline SAG2 contract and bounded-transport tests; no external API calls."""
import json
import multiprocessing
import os
import threading
import time
import unittest
from unittest import mock

import teaching_sag as sag


def row(cid, text, doc=None):
    return {"chunk_id": cid, "doc_id": doc or "doc-" + cid,
            "title": "", "section": "", "text": text}


def answer(payload, scores=None):
    body = json.loads(payload)
    return json.dumps({"model": "jev-1.13.0", "answers": {
        key: {"type": "noul", "noul": (scores or {}).get(key, 0.9)}
        for key in body["questions"]}}).encode()


# Spawn-safe fake workers exercise the real Pipe/deadline/reaping path.
def fake_worker(pipe, key):
    try:
        pipe.send("ready")
        while True:
            payload, timeout = pipe.recv()
            pipe.send(answer(payload))
    except (EOFError, OSError):
        pass
    finally:
        pipe.close()


def slow_worker(pipe, key):
    pipe.send("ready")
    pipe.recv()
    time.sleep(10)


class Response:
    status = 200

    def __init__(self, raw):
        self.raw = raw
        self.read_limit = None
        self.closed = False

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.closed = True

    def read(self, limit):
        self.read_limit = limit
        return self.raw


class SagTests(unittest.TestCase):
    def setUp(self):
        # Synthetic test key only; never read the host's configured credentials.
        self.env = mock.patch.dict(os.environ, {"CAMPUS_JEV_API_KEY": "test-key"})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.calls = []

    def request(self, payload, key, deadline):
        self.calls.append(json.loads(payload))
        return answer(payload)

    def run_search(self, rows=None, query="alpha", authorize=None, request=None):
        with mock.patch.object(sag._Transport, "request", side_effect=request or self.request):
            return sag.search(query, rows if rows is not None else [row("a", "alpha")],
                              authorize or (lambda: True))

    def test_real_protocol_and_local_identity_mapping(self):
        chunk_id = 'candidate_999"\\injection'
        self.assertEqual(self.run_search([row(chunk_id, "alpha detail")]), [chunk_id])
        body = self.calls[0]
        self.assertEqual(body["model"], "jev-1.13.0")
        self.assertEqual(set(body["questions"]), {"candidate_1"})
        state = json.loads(body["state"])
        self.assertEqual(state["original_question"], "alpha")
        self.assertEqual(state["previously_retrieved_evidence"], [])
        q = body["questions"]["candidate_1"]
        self.assertEqual(q["type"], "noul")
        self.assertEqual(q["instructions"]["candidate_passage"], "alpha detail")
        self.assertEqual(set(q["criteria"]), {"true", "false"})
        self.assertNotIn(chunk_id, json.dumps(body))

    def test_first_batch_leaves_space_for_another_handout(self):
        rows = [row(str(i), "alpha beta gamma", "lead") for i in range(10)]
        rows.append(row("other", "alpha evidence", "alternate"))
        self.run_search(rows, query="alpha beta gamma")
        questions = self.calls[0]["questions"]
        self.assertEqual(len(questions), 6)
        self.assertIn("candidate_11", questions)

    def test_two_expansions_and_reevaluation(self):
        rows = [row("a", "alpha bridge"), row("b", "bridge delta"), row("c", "delta omega")]
        result = self.run_search(rows)
        self.assertEqual(set(result), {"a", "b", "c"})
        self.assertEqual(len(self.calls), 3)
        self.assertEqual(set(self.calls[0]["questions"]), {"candidate_1"})
        self.assertEqual(set(self.calls[1]["questions"]), {"candidate_1", "candidate_2"})
        self.assertEqual(set(self.calls[2]["questions"]), {"candidate_1", "candidate_2", "candidate_3"})
        state = json.loads(self.calls[2]["state"])
        self.assertEqual(len(state["previously_retrieved_evidence"]), 2)
        self.assertTrue(all("previous_jev_score" in c for c in state["previously_retrieved_evidence"]))

    def test_reevaluation_replaces_old_score(self):
        def request(payload, *args):
            first = not self.calls
            self.calls.append(json.loads(payload))
            return answer(payload, {"candidate_1": 0.95 if first else 0.1, "candidate_2": 0.8})
        self.assertEqual(self.run_search([row("a", "alpha bridge"), row("b", "bridge")],
                                         request=request), ["b"])

    def test_cutoff_top_three_and_dpp_diversity(self):
        rows = [row("a", "alpha duplicate duplicate"), row("b", "alpha duplicate duplicate"),
                row("c", "alpha independent"), row("d", "alpha other"), row("e", "alpha threshold")]
        def request(payload, *args):
            return answer(payload, {"candidate_1": 0.95, "candidate_2": 0.94,
                "candidate_3": 0.8, "candidate_4": 0.299, "candidate_5": 0.30})
        result = self.run_search(rows, request=request)
        self.assertEqual(result, ["a", "c", "e"])

    def test_at_most_six_candidates_per_batch(self):
        rows = [row(str(i), "alpha bridge text" + str(i)) for i in range(20)]
        result = self.run_search(rows)
        self.assertLessEqual(len(result), 3)
        self.assertLessEqual(len(self.calls), 3)
        self.assertTrue(all(len(c["questions"]) <= 6 for c in self.calls))

    def test_revoke_before_first_batch(self):
        self.assertEqual(self.run_search(authorize=lambda: False), [])
        self.assertEqual(self.calls, [])

    def test_revoke_between_batches_discards_partial_result(self):
        auth = mock.Mock(side_effect=[True, False])
        self.assertEqual(self.run_search([row("a", "alpha bridge"), row("b", "bridge")],
                                         authorize=auth), [])
        self.assertEqual(auth.call_count, 2)
        self.assertEqual(len(self.calls), 1)

    def test_authorization_exceptions_propagate_even_on_later_batch(self):
        errors = [RuntimeError("revoked"), ValueError("invalid"), sag.sqlite3.OperationalError("closed")]
        for error in errors:
            with self.subTest(type=type(error)):
                auth = mock.Mock(side_effect=[True, error])
                with self.assertRaises(type(error)) as caught:
                    self.run_search([row("a", "alpha bridge"), row("b", "bridge")], authorize=auth)
                self.assertIs(caught.exception, error)
        # Capacity must be returned even after exceptions.
        self.assertEqual(self.run_search(), ["a"])

    def test_authorization_on_callers_thread(self):
        owner = threading.get_ident()
        def authorize():
            self.assertEqual(threading.get_ident(), owner)
            return True
        self.assertEqual(self.run_search(authorize=authorize), ["a"])

    def test_missing_key_candidates_and_invalid_inputs_make_no_call(self):
        with mock.patch.dict(os.environ, {"CAMPUS_JEV_API_KEY": ""}):
            self.assertEqual(self.run_search(), [])
        for rows, query in [([], "alpha"), ([row("a", "beta")], "alpha"),
                            ([row("a", "alpha")], ""), ([{}], "alpha"),
                            ([row("a", "alpha"), row("a", "other")], "alpha"),
                            ([row("a", "x" * 8001)], "alpha"),
                            ([row("a", "alpha\ud800")], "alpha"),
                            ([row("a", "alpha")], "alpha\ud800"),
                            ([row(str(i), "alpha") for i in range(2049)], "alpha")]:
            with self.subTest(query=query, count=len(rows)):
                self.assertEqual(self.run_search(rows, query), [])
        self.assertEqual(self.calls, [])

    def test_metadata_search_fts_escaping_and_snapshot_not_mutated(self):
        rows = [row("a", "payload")]
        rows[0].update(title="alpha", section=None, embedding=b"unused")
        before = [dict(r) for r in rows]
        self.assertEqual(self.run_search(rows, 'alpha " OR * NOT'), ["a"])
        self.assertEqual(rows, before)
        self.assertNotIn("embedding", json.dumps(self.calls))

    def test_malformed_replies_fail_closed(self):
        valid = {"model": "jev-1.13.0", "answers": {"candidate_1": {"type": "noul", "noul": 0.9}}}
        invalid = [b"garbage", b"[]", b"null", b'{}', b'{"x":0,"x":1}',
                   json.dumps({**valid, "model": "other"}).encode(),
                   json.dumps({**valid, "answers": {}}).encode(),
                   json.dumps({**valid, "answers": {"candidate_2": {"type": "noul", "noul": 1}}}).encode()]
        for score in [True, None, "0.8", -1, 1.1, 10**400, float("nan"), float("inf")]:
            invalid.append(json.dumps({**valid, "answers": {"candidate_1": {"type": "noul", "noul": score}}}).encode())
        invalid.append(json.dumps({**valid, "answers": {"candidate_1": {"type": "bool", "noul": 1}}}).encode())
        for raw in invalid:
            with self.subTest(raw=raw):
                self.assertEqual(self.run_search(request=lambda *args: raw), [])

    def test_partial_failure_discards_prior_success(self):
        def request(payload, *args):
            if self.calls:
                raise sag._Unavailable()
            self.calls.append(json.loads(payload))
            return answer(payload)
        self.assertEqual(self.run_search([row("a", "alpha bridge"), row("b", "bridge")], request=request), [])

    def test_http_fixed_endpoint_single_attempt_and_bounded_read(self):
        response = Response(b'{}')
        opener = mock.Mock()
        opener.open.return_value = response
        with mock.patch.object(sag.urllib.request, "build_opener", return_value=opener) as build:
            self.assertEqual(sag._http(b'{}', "test-key", 0.2), b'{}')
        req = opener.open.call_args.args[0]
        self.assertEqual(req.full_url, "https://api.typesafe.ai/v1/systemone")
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(req.headers["Authorization"], "Bearer test-key")
        self.assertEqual(opener.open.call_count, 1)
        self.assertEqual(response.read_limit, sag._MAX_RESPONSE + 1)
        self.assertTrue(response.closed)
        self.assertIsInstance(build.call_args.args[1], sag._NoRedirect)
        self.assertEqual(build.call_args.args[0].proxies, {})
        self.assertIsNone(sag._NoRedirect().redirect_request(None, None, 302, "", {}, "https://other"))

    def test_network_timeout_and_oversize_are_not_retried(self):
        for error in [TimeoutError(), OSError("connection failed")]:
            pipe = mock.Mock()
            pipe.recv.return_value = (b'{}', 0.1)
            with mock.patch.object(sag, "_http", side_effect=error) as http:
                sag._http_worker(pipe, "test-key")
            self.assertEqual(http.call_count, 1)
            self.assertEqual(pipe.send.call_args_list, [mock.call("ready"), mock.call(None)])
            pipe.close.assert_called_once()
        response = Response(b'x' * (sag._MAX_RESPONSE + 1))
        opener = mock.Mock()
        opener.open.return_value = response
        with mock.patch.object(sag.urllib.request, "build_opener", return_value=opener):
            with self.assertRaises(sag._Unavailable):
                sag._http(b'{}', "test-key", 0.1)

    def test_one_deadline_spans_all_scoring_rounds(self):
        clock = [100.0]
        deadlines = []
        def request(payload, key, deadline):
            deadlines.append(deadline)
            clock[0] += 1.0
            return answer(payload)
        with mock.patch.object(sag.time, "monotonic", side_effect=lambda: clock[0]):
            result = self.run_search([row("a", "alpha bridge"), row("b", "bridge delta"),
                                      row("c", "delta omega")], request=request)
        self.assertEqual(result, [])
        self.assertEqual(len(deadlines), 3)
        self.assertEqual(len(set(deadlines)), 1)
        self.assertLessEqual(deadlines[0], 103.0)

    def test_no_external_send_after_slow_authorization_exhausts_budget(self):
        clock = [100.0]
        def authorize():
            clock[0] += 4.0
            return True
        with mock.patch.object(sag.time, "monotonic", side_effect=lambda: clock[0]):
            self.assertEqual(self.run_search(authorize=authorize), [])
        self.assertEqual(self.calls, [])

    def test_index_failure_and_wire_limit_are_safe_fallbacks(self):
        with mock.patch.object(sag.sqlite3, "connect") as connect:
            db = connect.return_value
            db.execute.side_effect = sag.sqlite3.OperationalError("FTS5 unavailable")
            self.assertEqual(self.run_search(), [])
            db.close.assert_called_once()
        with mock.patch.object(sag, "_MAX_WIRE", 50):
            self.assertEqual(self.run_search(), [])
        self.assertEqual(self.calls, [])

    def test_global_capacity_is_nonblocking(self):
        with mock.patch.object(sag, "_SLOTS", threading.BoundedSemaphore(1)):
            sag._SLOTS.acquire()
            try:
                before = time.monotonic()
                self.assertEqual(self.run_search(), [])
                self.assertLess(time.monotonic() - before, 0.2)
            finally:
                sag._SLOTS.release()

    def test_spawn_transport_protocol_and_cleanup_no_thread_leaks(self):
        before_threads = {t.ident for t in threading.enumerate()}
        before_children = {p.pid for p in multiprocessing.active_children()}
        with mock.patch.object(sag, "_http_worker", fake_worker):
            self.assertEqual(sag.search("alpha", [row("a", "alpha")], lambda: True), ["a"])
        self.assertEqual({t.ident for t in threading.enumerate()}, before_threads)
        self.assertEqual({p.pid for p in multiprocessing.active_children()}, before_children)

    def test_entire_request_timeout_kills_and_reaps_blocked_io(self):
        before_children = {p.pid for p in multiprocessing.active_children()}
        started = time.monotonic()
        with mock.patch.object(sag, "_http_worker", slow_worker), mock.patch.object(sag, "_BUDGET", 0.6):
            self.assertEqual(sag.search("alpha", [row("a", "alpha")], lambda: True), [])
        self.assertLess(time.monotonic() - started, 0.85)
        self.assertEqual({p.pid for p in multiprocessing.active_children()}, before_children)


if __name__ == "__main__":
    unittest.main()
