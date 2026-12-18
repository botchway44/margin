"""The chat store for desktop/test/change-approval.mjs, with a Google that is entirely fake: an in-memory Keychain (the owner's real Keychain is
never touched) and one account, ana@example.com, who ticked Drive and "Sheets: edit", whose fake token endpoint and fake Sheets API run on
127.0.0.1 (FAKE_GOOGLE_PORT, from store/tests/helpers/fake_google.py, which also answers /__state and /__edit so the spec can read and change the sheet).
Run from store/ as `uv run python <this file> --port ... <the usual chatstore flags>`."""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "store" / "tests" / "helpers"))

import chatstore.server as server  # noqa: E402
from chatstore.google import Endpoints, GoogleAccounts  # noqa: E402
from chatstore.keychain import MemoryKeychain  # noqa: E402
from fake_google import FakeGoogle  # noqa: E402
from fake_sheets import FakeSheet, FakeTab  # noqa: E402

PORT = int(os.environ["FAKE_GOOGLE_PORT"])
CLIENT_ID = "fake-123.apps.googleusercontent.com"
SSID = "1AbCdEfGhIjKlMnOpQrStUv"
CLIENT = {
    "installed": {
        "client_id": CLIENT_ID,
        "project_id": "fake-project",
        "client_secret": "fake-secret-1",
        "auth_uri": "https://accounts.google.com/o/oauth2/auth",
        "token_uri": "https://oauth2.googleapis.com/token",
        "redirect_uris": ["http://localhost"],
    }
}
HEAD = ["Job ID", "Title", "Status", "Owner", "Notes"]

fake = FakeGoogle(PORT)
rows = [HEAD] + [
    [f"JR{28000 + i}", f"Role {i}", "Open", "ann", ""] for i in range(1, 300)
]
rows[295] = [
    "JR28715",
    "Data engineer",
    "Interviewing",
    "kwame",
    "re-posted",
]  # sheet row 296
fake.sheets["ana@example.com"] = {
    SSID: FakeSheet(
        "Hiring tracker 2026",
        [FakeTab(0, "Full time", rows, rows=1204, cols=15, frozen=1)],
    )
}
fake.drive["ana@example.com"] = {
    SSID: {
        "meta": {"id": SSID, "owners": [{"emailAddress": "ana@example.com"}]},
        "content": b"",
    }
}  # her own file
google = GoogleAccounts(
    MemoryKeychain(),
    Endpoints(
        token=f"{fake.base}/token",
        revoke=f"{fake.base}/revoke",
        drive=f"{fake.base}/drive/v3",
        sheets=f"{fake.base}/v4",
    ),
    test_hosts={fake.host},
)
google.set_client(json.dumps(CLIENT))
google.connect(
    "ana@example.com",
    fake.add_account("ana@example.com", "rt-ana-0001"),
    ["drive", "sheets_edit"],
    CLIENT_ID,
)
server.GoogleAccounts = lambda *args, **kwargs: google  # the one place main() makes it
sys.argv = ["chatstore", *sys.argv[1:]]
server.main()
