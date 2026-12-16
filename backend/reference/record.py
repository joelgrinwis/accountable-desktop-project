"""Records the Python backend's answer to every JSON read, for every sample record.

The recordings are the reference a TypeScript backend is checked against (INTENT.md,
criterion 2). Run it with `npm run record:backend`. It starts the backend on a new
database with the sample data, reads each route with each sample record's id, and writes
one file per route into `backend/reference/recordings/`.

The date and the time zone come from outside the backend's code: `TZ` is set here and
the clock is fixed by the two functions every part of the backend reads the time through.
"""

import json
import os
import shutil
import sys
import tempfile
from collections.abc import Mapping
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

FIXED_ZONE = "UTC"
FIXED_NOW = datetime(2026, 10, 31, 15, 0, 0)
HERE = Path(__file__).parent
OUTPUT = HERE / "recordings"

# Routes that are not JSON reads of business data, or that the desktop app no longer has.
SKIPPED = {
    "/api/local/teammates",  # sign-in, gone in the desktop app
    "/api/me",  # who is signed in, gone with sign-in
    "/api/settings/logo",  # an image, not JSON
    "/api/invoices/{invoice_id}/pdf",  # PDFs are checked against backend/tests/characterization
    "/api/quotes/{quote_id}/pdf",
}

# Where each path parameter's ids come from.
ID_LISTS = {
    "organization_id": "/api/organizations",
    "contact_id": "/api/contacts",
    "deal_id": "/api/deals",
    "product_id": "/api/products?include_archived=true",
    "quote_id": "/api/quotes",
    "invoice_id": "/api/invoices",
    "bill_id": "/api/bills",
}
SEARCH_TEXTS = ["a", "e", "co", "inc", "zzz-nothing"]
PERIODS = ["month", "quarter", "year"]
# Routes that refuse a request without parameters. They are recorded in `record_variants`.
NEED_PARAMETERS = {
    "/api/search",
    "/api/cash-flow/expected",
    "/api/books/profit-and-loss/entries",
}
FORECAST_MONTHS = ("2026-10", "2026-11", "2026-12", "2027-01")


def prepare_environment() -> Path:
    folder = Path(tempfile.mkdtemp(prefix="accountable-reference-"))
    os.environ["TZ"] = FIXED_ZONE
    os.environ["ACCOUNTABLE_DB"] = str(folder / "reference.db")
    for name in ("DATABASE_URL", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"):
        os.environ.pop(name, None)
    return folder


def fix_clock() -> None:
    from accountable import db

    today = FIXED_NOW.date()
    patch.object(db, "local_today", lambda: today).start()
    patch.object(db, "utc_now", lambda: FIXED_NOW).start()


def slug(path: str, query: Mapping[str, object]) -> str:
    name = path.removeprefix("/api/").strip("/").replace("/", "__").replace("{", "").replace("}", "")
    for key, value in sorted(query.items()):
        name += f"--{key}-{value}"
    return name.replace(" ", "_")


class Recorder:
    def __init__(self, client) -> None:
        self.client = client
        self.recordings: dict[str, dict] = {}

    def record(self, path: str, query: Mapping[str, object] | None = None) -> object:
        query = query or {}
        reply = self.client.get(path, params=query)
        if "application/json" not in reply.headers.get("content-type", ""):
            raise SystemExit(f"{path} {query} did not answer JSON: {reply.status_code}")
        body = reply.json()
        self.recordings[slug(path, query)] = {"path": path, "query": query, "status": reply.status_code, "body": body}
        return body

    def ids(self, source: str) -> list[int]:
        path, _, raw = source.partition("?")
        query = dict(part.split("=") for part in raw.split("&")) if raw else {}
        body = self.client.get(path, params=query).json()
        rows = body if isinstance(body, list) else next(value for value in body.values() if isinstance(value, list))
        return [row["id"] for row in rows]


def record_everything(recorder: Recorder, reads: set[str]) -> None:
    ids = {name: recorder.ids(source) for name, source in ID_LISTS.items()}
    for path in sorted(reads):
        if path in SKIPPED:
            continue
        if path in NEED_PARAMETERS:
            continue
        if "{" not in path:
            recorder.record(path)
            continue
        record_for_records(recorder, path, ids)
    record_variants(recorder, ids)


def record_for_records(recorder: Recorder, path: str, ids: dict[str, list[int]]) -> None:
    parameters = [part.strip("{}") for part in path.split("/") if part.startswith("{")]
    if parameters == ["key"]:
        from accountable.books import accounts

        for key in accounts.KEYS:
            recorder.record(path.replace("{key}", key))
        return
    for record_id in ids[parameters[0]]:
        recorder.record(path.replace("{" + parameters[0] + "}", str(record_id)))


def record_variants(recorder: Recorder, ids: dict[str, list[int]]) -> None:
    for text in SEARCH_TEXTS:
        recorder.record("/api/search", {"q": text})
    for organization_id in ids["organization_id"]:
        for path in ("/api/bills", "/api/invoices", "/api/quotes"):
            recorder.record(path, {"organization_id": organization_id})
    for deal_id in ids["deal_id"]:
        for path in ("/api/invoices", "/api/quotes"):
            recorder.record(path, {"deal_id": deal_id})
    for quote_id in ids["quote_id"]:
        recorder.record("/api/invoices", {"quote_id": quote_id})
    for period in PERIODS:
        recorder.record("/api/books/profit-and-loss", {"period": period})
    record_books_variants(recorder)
    for month in FORECAST_MONTHS:
        recorder.record("/api/cash-flow/expected", {"month": month})
    recorder.record("/api/aged-balances/customers", {"on": FIXED_NOW.date().isoformat()})
    recorder.record("/api/aged-balances/suppliers", {"on": FIXED_NOW.date().isoformat()})
    recorder.record("/api/books/balances", {"on": FIXED_NOW.date().isoformat()})


def all_entries(recorder: Recorder) -> list[dict]:
    entries: list[dict] = []
    while True:
        page = recorder.client.get("/api/books/entries", params={"limit": 100, "offset": len(entries)}).json()
        entries += page["entries"]
        if not page["entries"] or len(entries) >= page["total"]:
            return entries


def record_books_variants(recorder: Recorder) -> None:
    """The entries behind each record, and behind each figure of the profit and loss over the sample's year."""
    everything = all_entries(recorder)
    for kind, source_id in sorted({(entry["kind"], entry["source_id"]) for entry in everything}):
        recorder.record("/api/books/entries", {"kind": kind, "source_id": source_id})
    for figure in ("revenue", "expenses", "profit"):
        window = {"figure": figure, "from": "2026-01-01", "to": FIXED_NOW.date().isoformat()}
        recorder.record("/api/books/profit-and-loss/entries", window)


def write(recordings: dict[str, dict]) -> None:
    if OUTPUT.exists():
        shutil.rmtree(OUTPUT)
    OUTPUT.mkdir(parents=True)
    for name, recording in recordings.items():
        text = json.dumps(recording, indent=1, sort_keys=True, ensure_ascii=False)
        (OUTPUT / f"{name}.json").write_text(text + "\n", encoding="utf-8")


def record_all() -> dict[str, dict]:
    """Every recording, from a new database with the sample data. Run in a process of its own: it fixes the clock."""
    folder = prepare_environment()
    try:
        fix_clock()
        from accountable import users
        from accountable.main import app
        from fastapi.testclient import TestClient

        local = ("127.0.0.1", 50000)
        with TestClient(app, base_url="http://localhost", client=local) as client:
            token = client.post("/api/local/sign-in", json={"user_id": users.TEAMMATES[0].id}).json()["token"]
            client.headers.update({"Authorization": f"Bearer {token}"})
            reads = {path for path, operations in app.openapi()["paths"].items() if "get" in operations}
            recorder = Recorder(client)
            record_everything(recorder, reads)
            return recorder.recordings
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def main() -> None:
    recordings = record_all()
    write(recordings)
    print(f"Recorded {len(recordings)} answers in {OUTPUT}")


if __name__ == "__main__":
    sys.exit(main())
