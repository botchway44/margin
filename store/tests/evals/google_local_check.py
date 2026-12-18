"""A real local check with no Google: the desktop's sign-in code (node) against a fake Google and a real store server.

    cd store && uv run python tests/evals/google_local_check.py

Steps: upload a client file to the store, run the desktop connect flow (scripted browser, PKCE, loopback), see the account in
GET /api/google/accounts (no tokens), then run a scheduled job's agent loop whose model calls gmail_search through the fake.
"""

import json
import os
import subprocess
import sys
import threading
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "helpers"))  # run by path: the helpers folder is not on the path yet (pytest gets it from pyproject.toml)

from chatstore.agent_run import AgentRunner  # noqa: E402
from chatstore.bridge import SignedInBrowser  # noqa: E402
from chatstore.db import Store  # noqa: E402
from chatstore.google import Endpoints, GoogleAccounts  # noqa: E402
from chatstore.keychain import MemoryKeychain  # noqa: E402
from chatstore.server import make_server  # noqa: E402
from fake_google import FakeGoogle, text_message  # noqa: E402
from google_rig import UI_HEADERS, UI_ORIGIN, client_file  # noqa: E402
from repo_paths import REPO  # noqa: E402
from schedule_rig import FakeModel, FakeSandbox, call  # noqa: E402

PORT = 8131


def main() -> int:
    fake = FakeGoogle()
    fake.sign_in_as = "owner@example.com"
    fake.mail["owner@example.com"] = [text_message("m1", "Bank <bank@example.com>", "Your statement", "Statement ready", "Statement ready")]
    keychain = MemoryKeychain()
    google = GoogleAccounts(keychain, Endpoints(token=f"{fake.base}/token", revoke=f"{fake.base}/revoke", gmail=f"{fake.base}/gmail/v1", calendar=f"{fake.base}/calendar/v3",
                                      drive=f"{fake.base}/drive/v3", people=f"{fake.base}/v1", tasks=f"{fake.base}/tasks/v1"),
                            test_hosts={fake.host})
    bridge = SignedInBrowser()
    token = "local-check-pairing-token-0123456789"
    bridge.hello(token)
    server = make_server(Store(":memory:"), PORT, {UI_ORIGIN}, bridge=bridge, google=google)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{PORT}"

    page = json.loads(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers=UI_HEADERS), timeout=10).read())["token"]  # the page token the POST routes need

    def http(method: str, path: str, body: str | None = None) -> dict:
        request = urllib.request.Request(base + path, body.encode() if body is not None else None, {"content-type": "application/json", "x-margin-ui": page}, method=method)
        with urllib.request.urlopen(request, timeout=20) as response:
            return json.loads(response.read())

    try:
        print("1. upload the client file:", http("POST", "/api/google/client", client_file()))
        node = REPO / "desktop" / "test" / "google-local-check.js"
        env = {**os.environ, "STORE_URL": base, "FAKE_GOOGLE": fake.base, "BRIDGE_TOKEN": token}
        done = subprocess.run(["node", str(node)], env=env, capture_output=True, text=True, timeout=60)
        print("2. desktop connect flow:", done.stdout.strip() or done.stderr.strip()[:300])
        assert done.returncode == 0, "the desktop flow failed"
        raw = urllib.request.urlopen(base + "/api/google/accounts", timeout=10).read().decode()
        accounts = json.loads(raw)["accounts"]
        print("3. GET /api/google/accounts:", [{k: v for k, v in a.items() if k != "connectedAt"} for a in accounts])
        assert [a["email"] for a in accounts] == ["owner@example.com"] and accounts[0]["scopes"] == ["calendar", "contacts", "drive", "gmail", "tasks"]
        assert "rt-" not in raw and "refresh" not in raw and "at-" not in raw, "a token leaked into the reply"
        pkce = [r for r in fake.requests if r["path"] == "/auth"][0]["query"]
        assert pkce["code_challenge_method"] == "S256" and pkce["access_type"] == "offline" and pkce["prompt"] == "select_account consent"
        print("4. consent request had PKCE S256, offline access, prompt=consent, loopback redirect", pkce["redirect_uri"].rsplit(":", 1)[0])
        model = FakeModel([{"content": "", "tool_calls": [call("gmail_search", {"account": "owner@example.com", "query": "statement"})]}, {"content": "Found 1 mail from the bank."}])
        result = AgentRunner(model.url, FakeSandbox(), None, google=google)({"id": "j-00000001", "name": "Mail", "prompt": "check", "googleAccounts": ["owner@example.com"]}, lambda: False)
        step = result.steps[0]
        print("5. job run:", result.status, "|", result.answer, "| gmail_search ok =", step["ok"], "| result has the message:", "Your statement" in step["result"])
        assert result.status == "ok" and step["ok"] and "Your statement" in step["result"]
        print("ALL GOOD")
        return 0
    finally:
        server.shutdown()
        fake.close()


if __name__ == "__main__":
    raise SystemExit(main())
