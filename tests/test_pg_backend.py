"""Use a disposable local cluster only. No service credentials or real accounts."""
import multiprocessing
import os
import unittest
from concurrent.futures import ProcessPoolExecutor
from unittest.mock import patch

import db_backend
from tests.support import DemoServer


def _worker(env, barrier):
    os.environ.update(env)
    global ready
    ready = barrier


def _race(call):
    import app_server
    import relay
    ready.wait(25)
    if call == "register":
        from tests.support import TEST_AUTH_VALUE
        return app_server.do_register("student", "2024001075", TEST_AUTH_VALUE, "register")[0]
    if call == "key":
        return int(bool(relay.issue_key(app_server.RELAY_DB, "student-race", "same")["plaintext"]))
    return app_server.do_consume(*call)[0]


class BackendTests(unittest.TestCase):
    def test_bindings_and_quoted_text(self):
        q = db_backend._query("SELECT 'actor? %', ?, 'a''?b', \"?\" -- ?")
        self.assertEqual(q, "SELECT 'actor? %%', %s, 'a''?b', \"?\" -- ?")
        self.assertIn("ON CONFLICT DO NOTHING", db_backend._query("INSERT OR IGNORE INTO t VALUES(?)"))

    def test_half_config_never_falls_back(self):
        with patch.dict(os.environ, CAMPUS_MAIN_DSN="dbname=campus", CAMPUS_RELAY_DSN=""):
            with self.assertRaises(ValueError):
                db_backend.connect(":memory:")

    @unittest.skipUnless(os.getenv("CAMPUS_TEST_PG_SOCKET"), "Requires an isolated test cluster")
    def test_multiprocess_registration_grant_key_and_balance(self):
        with DemoServer() as server:
            env = dict(CAMPUS_MAIN_DSN=server.dsns[0], CAMPUS_RELAY_DSN=server.dsns[1],
                       DEMO_DB=server.db_path, DEMO_RELAY_DB=server.relay_path,
                       NEW_API_ENABLED="1", NEW_API_TOKEN=server.new_api.token,
                       NEW_API_USER_ID="1", NEW_API_BASE_URL=server.new_api.base_url,
                       OPENBLAS_NUM_THREADS="1")
            ctx = multiprocessing.get_context("spawn")
            with ProcessPoolExecutor(4, mp_context=ctx, initializer=_worker,
                                     initargs=(env, ctx.Barrier(4))) as pool:
                self.assertEqual(sorted(pool.map(_race, ["register"] * 4)), [201, 409, 409, 409])
                with server.connect() as db:
                    owner, before = db.execute("SELECT owner_ref,balance FROM students WHERE identity=?",
                                               ("2024001075",)).fetchone()
                    self.assertEqual(db.execute("SELECT count(*) FROM ledger WHERE kind='grant' AND owner_ref=?",
                                                (owner,)).fetchone()[0], 1)
                creates = server.new_api.create_count
                self.assertEqual(sum(pool.map(_race, ["key"] * 4)), 1)
                self.assertEqual(server.new_api.create_count, creates + 1)
                self.assertEqual(list(pool.map(_race, [(owner, 100, "one")] * 4)), [200] * 4)
                results = list(pool.map(_race, [(owner, before - 100, str(i)) for i in range(4)]))
                self.assertEqual(sorted(results), [200, 409, 409, 409])
                with server.connect() as db:
                    self.assertEqual(db.execute("SELECT balance FROM students WHERE owner_ref=?",
                                                (owner,)).fetchone()[0], 0)
                    self.assertEqual(db.execute("SELECT sum(amount) FROM ledger WHERE owner_ref=?",
                                                (owner,)).fetchone()[0], 0)
