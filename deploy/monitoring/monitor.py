"""Standalone Xboard probes. Requires Python 3.10+ and optional PostgreSQL psql."""
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import time
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from http.client import HTTPException


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def probe_api(base, endpoint):
    request = Request(f"{base}/api/v1/{endpoint}", headers={"Cache-Control": "no-cache"})
    try:
        with build_opener(NoRedirect).open(request, timeout=3) as response:
            body = json.loads(response.read(4096))
            if not isinstance(body, dict) or response.status != 200:
                return False
            data = body.get("data") if endpoint == "health" else body
            return isinstance(data, dict) and data.get("service") == "xboard-api" and data.get("status") == "ok"
    except (OSError, ValueError, HTTPException):
        return False


def probe_database():
    # libpq uses PGHOST, PGPORT, PGDATABASE, PGUSER and PGPASSFILE.
    try:
        check = subprocess.run(
            ["psql", "-X", "-w", "-Atq", "-c", "SELECT 1"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=3, check=False,
        )
        return check.returncode == 0 and check.stdout.strip() == b"1"
    except (OSError, subprocess.TimeoutExpired):
        return False


def classify(live, ready, postgres):
    # A failed application probe cannot prove a database outage.
    faults = set()
    if not live:
        faults.add("api")
    if postgres is False:
        faults.add("postgres")
    if live and not ready and postgres is not False:
        faults.add("readiness")
    return faults


def update(state, site, checks, now):
    faults = classify(**checks)
    events = state.setdefault("pending", [])
    for kind in ("api", "postgres", "readiness"):
        if kind == "postgres" and checks["postgres"] is None:
            continue
        entry = state.setdefault(kind, {"failures": 0, "successes": 0})
        if kind == "readiness" and checks["ready"] and not checks["live"]:
            # Conflicting probes cannot confirm recovery.
            entry["successes"] = entry["failures"] = 0
            continue
        if kind in faults or (kind == "readiness" and not checks["ready"]):
            entry["successes"] = 0
            if entry["failures"] == 0:
                entry["first_failure"] = now
            entry["failures"] += 1
            # Count every failed readiness probe, even when the suspected cause
            # changes. Only suppress delivery if another open incident covers it.
            # The two direct checks have already processed this sample.
            if kind == "readiness" and (
                "opened_at" in state["api"]
                or (checks["postgres"] is not None and "opened_at" in state["postgres"])
            ):
                continue
            if "opened_at" not in entry:
                if entry["failures"] < 3:
                    continue
                event = "opened"
                entry["opened_at"] = entry["first_failure"]
            elif now - entry["last_notice"] >= 1800:
                event = "reminder"
            else:
                continue
        else:
            entry["failures"] = 0
            entry["successes"] += 1
            if "opened_at" not in entry or entry["successes"] < 2:
                continue
            event = "recovered"
        started = entry["opened_at"]
        events.append({
            "id": f"{site}:{kind}:{started}:{event}:{now}",
            "site": site, "check": kind, "event": event, "at": now,
            "started_at": started, "duration_seconds": max(0, now - started),
            "checks": checks,
        })
        entry["last_notice"] = now
        if event == "recovered":
            del entry["opened_at"]


def save(path, state):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
    temp.replace(path)


def deliver(url, event):
    request = Request(url, data=json.dumps(event).encode(), headers={
        "Content-Type": "application/json", "Idempotency-Key": quote(event["id"], safe=":"),
    })
    try:
        with build_opener(NoRedirect).open(request, timeout=8) as response:
            return 200 <= response.status < 300
    except (OSError, ValueError, HTTPException):
        return False


def tick(base, site, path, hook, direct):
    state = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    if state.setdefault("site", site) != site:
        raise SystemExit("Use a separate state file for each site")
    with ThreadPoolExecutor(max_workers=3) as pool:
        live = pool.submit(probe_api, base, "health")
        ready = pool.submit(probe_api, base, "ready")
        db = pool.submit(probe_database) if direct else None
        checks = {"live": live.result(), "ready": ready.result(), "postgres": db.result() if db else None}
    now = int(time.time())
    update(state, site, checks, now)
    state["checked_at"] = now
    state["checks"] = checks
    save(path, state)
    # Preserve event order across restarts and temporary delivery failures.
    for event in state["pending"][:10]:
        if not deliver(hook, event):
            break
        state["pending"].pop(0)
        save(path, state)
    print(json.dumps({"at": now, **checks, "pending": len(state["pending"])}), flush=True)


def main():
    base = os.environ["MONITOR_BASE_URL"].rstrip("/")
    hook = os.environ["MONITOR_WEBHOOK_URL"]
    site = os.environ["MONITOR_SITE"]
    path = Path(os.getenv("MONITOR_STATE", "monitor-state.json"))
    direct = os.getenv("MONITOR_POSTGRES", "0") == "1"
    if not site.strip() or len(site) > 100:
        raise SystemExit("Set a site identifier with 1-100 characters")
    if urlsplit(hook).scheme != "https" or not urlsplit(hook).hostname:
        raise SystemExit("Set an HTTPS notification endpoint")
    if urlsplit(base).scheme not in ("http", "https") or not urlsplit(base).hostname:
        raise SystemExit("Set a valid site URL")
    if direct:
        from shutil import which
        if which("psql") is None:
            raise SystemExit("Install PostgreSQL client tools for direct checks")
    if direct and not all(os.getenv(k) for k in ("PGHOST", "PGDATABASE", "PGUSER")):
        raise SystemExit("PostgreSQL probes require PGHOST, PGDATABASE and PGUSER")
    path.parent.mkdir(parents=True, exist_ok=True)
    while True:
        start = time.monotonic()
        tick(base, site, path, hook, direct)
        time.sleep(max(0, 30 - (time.monotonic() - start)))


if __name__ == "__main__":
    main()
