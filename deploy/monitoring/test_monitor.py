"""All HTTP traffic stays on an ephemeral loopback receiver."""
from contextlib import ExitStack, redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch

import monitor


class Receiver(BaseHTTPRequestHandler):
    def do_GET(self):
        healthy = self.path == "/api/v1/health"
        payload = {"service": "xboard-api", "status": "ok"}
        self.send_response(200 if healthy or self.server.ready else 503)
        self.end_headers()
        self.wfile.write(json.dumps({"data": payload} if healthy else payload).encode())

    def do_POST(self):
        event = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.inbox.append((self.headers["Idempotency-Key"], event))
        self.send_response(204 if self.server.accept else 503)
        self.end_headers()

    def log_message(self, *_):
        pass


class MonitorTests(unittest.TestCase):
    def test_continuous_readiness_failure_survives_changes_of_cause(self):
        for direct in (True, False):
            with self.subTest(direct=direct):
                state = {}
                for i in range(20):
                    checks = {"live": direct or bool(i % 2), "ready": False,
                              "postgres": bool(i % 2) if direct else None}
                    monitor.update(state, "test", checks, i * 30)
                self.assertEqual([(e["check"], e["event"], e["started_at"], e["at"])
                                  for e in state["pending"]], [("readiness", "opened", 0, 60)])
                healthy = {"live": True, "ready": True, "postgres": True if direct else None}
                for i in range(20, 24):
                    monitor.update(state, "test", healthy, i * 30)
                self.assertEqual([e["event"] for e in state["pending"]], ["opened", "recovered"])
                self.assertEqual(state["pending"][-1]["at"], 630)

    def test_persistent_direct_failure_does_not_duplicate_readiness_alert(self):
        state = {}
        for i in range(66):
            monitor.update(state, "test", {"live": True, "ready": False, "postgres": False}, i * 30)
        self.assertEqual([(e["check"], e["event"]) for e in state["pending"]],
                         [("postgres", "opened"), ("postgres", "reminder")])

    def test_classification(self):
        self.assertEqual(monitor.classify(False, False, None), {"api"})
        self.assertEqual(monitor.classify(False, False, True), {"api"})
        self.assertEqual(monitor.classify(True, False, True), {"readiness"})
        self.assertEqual(monitor.classify(True, False, None), {"readiness"})
        self.assertEqual(monitor.classify(True, False, False), {"postgres"})
        self.assertEqual(monitor.classify(False, False, False), {"api", "postgres"})

    def test_thresholds_reminders_and_independent_recovery(self):
        state = {}
        def sample(now, api=True, db=True):
            monitor.update(state, "test", {"live": api, "ready": api and db, "postgres": db}, now)

        sample(0)
        sample(30, False)
        sample(60, False)
        sample(90)
        self.assertFalse(state["pending"])
        for t in [120, 150, 180, 210, 1950, 1980]:
            sample(t, False, False)
        self.assertEqual([e["event"] for e in state["pending"]], ["opened"] * 2 + ["reminder"] * 2)
        sample(2010, False)
        sample(2040, False)
        self.assertEqual(state["pending"][-1]["check"], "postgres")
        self.assertEqual(state["pending"][-1]["event"], "recovered")
        sample(2070)
        sample(2100)
        sample(2130)
        self.assertEqual(len(state["pending"]), 6)
        self.assertEqual(state["pending"][-1]["duration_seconds"], 1980)

    def test_api_outage_while_database_stays_up(self):
        state = {}
        for i in range(5):
            live = i >= 3
            monitor.update(state, "test", {"live": live, "ready": live, "postgres": True}, 30*i)
        self.assertEqual([(e["check"], e["event"]) for e in state["pending"]],
                         [("api", "opened"), ("api", "recovered")])

    def test_local_receiver_persists_and_replays_in_order(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), Receiver) as server, TemporaryDirectory() as folder, ExitStack() as cleanup:
            server.ready = server.accept = False
            server.inbox = []
            base = f"http://127.0.0.1:{server.server_port}"
            path = Path(folder) / "site.json"
            Thread(target=server.serve_forever, daemon=True).start()
            cleanup.callback(server.shutdown)
            with patch.object(monitor, "probe_database", return_value=False) as db, redirect_stdout(io.StringIO()):
                for _ in range(3):
                    monitor.tick(base, "测试站点", path, base, True)
                # Each tick reloads the persisted state as after a process restart.
                self.assertEqual(len(json.loads(path.read_text(encoding="utf-8"))["pending"]), 1)
                db.return_value = server.ready = True
                monitor.tick(base, "测试站点", path, base, True)
                server.accept = True
                monitor.tick(base, "测试站点", path, base, True)
                self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["pending"], [])
                self.assertEqual(len(server.inbox), 4)
                self.assertEqual(len({key for key, _ in server.inbox}), 2)
                self.assertEqual([e["event"] for _, e in server.inbox][-2:], ["opened", "recovered"])
                self.assertTrue(all(e["check"] == "postgres" for _, e in server.inbox))
                self.assertNotIn(base, path.read_text(encoding="utf-8"))
