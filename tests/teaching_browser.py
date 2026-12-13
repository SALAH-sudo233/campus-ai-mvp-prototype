"""Real teaching UI on an isolated DemoServer; no model calls or saved credentials.

Run: python3 -m tests.teaching_browser
Requires playwright-core via NODE_PATH and /usr/bin/google-chrome.
"""
import json
import os
from pathlib import Path
import sqlite3
import subprocess

from tests.support import DemoServer, register


def run():
    with DemoServer(new_api_enabled=False, env_overrides={
        "CAMPUS_EMBED_OFFLINE": "1", "CAMPUS_EMBEDDING_API_KEY": "",
    }) as server:
        accounts = {}
        for role, identity in (("teacher", "2024001014"), ("student", "2024001015")):
            code, account = register(server, identity)
            if code != 201:
                raise RuntimeError("test registration failed (HTTP %s)" % code)
            accounts[role] = {"token": account["token"]}
            # Fixture authority exists only in this server's temporary database.
            with sqlite3.connect(server.db_path) as conn:
                conn.row_factory = sqlite3.Row
                person = conn.execute("SELECT user_id,org_id,owner_ref FROM students WHERE identity=?",
                                      (identity,)).fetchone()
                accounts[role].update(dict(person))
                conn.execute("UPDATE org_memberships SET admission_status=? WHERE user_id=? AND org_id=?",
                             ("active", person["user_id"], person["org_id"]))
                if role == "teacher":
                    conn.execute("INSERT INTO teacher_qualifications(org_id,user_id,status) VALUES(?,?,?)",
                                 (person["org_id"], person["user_id"], "active"))
        env = os.environ.copy()
        # Credentials travel over stdin only, never argv, reports, screenshots or files.
        result = subprocess.run(
            ["node", str(Path(__file__).with_suffix(".js"))],
            input=json.dumps({"base": server.base, "accounts": accounts}), text=True,
            env=env, timeout=150, check=False,
        )
        return result.returncode


if __name__ == "__main__":
    raise SystemExit(run())
