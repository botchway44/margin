"""The chat store for the README screenshots, on throwaway state only (see screenshots.mjs).

It runs the normal `chatstore` with three differences, all so that nothing of the person's machine is touched:
- HOME is a temp folder (given as the first argument), so the sandbox work folder and every default path are throwaway;
- the Keychain is a MemoryKeychain holding an invented Google client and the invented account demo@example.com,
  so the real login Keychain is neither read nor written;
- the sandbox and the hidden browser never run docker (their stop/start are no-ops), so a real sandbox container is never stopped.
Run it with the store's own virtualenv: store/.venv/bin/python screenshots-store.py <home> <chatstore args...>
"""
import json
import os
import sys
import time

home = sys.argv[1]
os.makedirs(home, exist_ok=True)
os.environ["HOME"] = home
sys.argv = ["chatstore", *sys.argv[2:]]

from chatstore import browser, google, keychain, sandbox, server  # noqa: E402

memory = keychain.MemoryKeychain()
for module in (keychain, google, server):
    module.default_keychain = lambda: memory
accounts = google.GoogleAccounts(memory)
client_id = "000000000000-demo.apps.googleusercontent.com"
accounts.set_client(json.dumps({"installed": {"client_id": client_id, "project_id": "margin-demo", "auth_uri": "https://accounts.google.com/o/oauth2/auth", "token_uri": "https://oauth2.googleapis.com/token"}}))
accounts.connect("demo@example.com", "demo-refresh-token", ["gmail", "calendar", "drive"], client_id)
# the invented account must read as signed in WITHOUT asking Google (the connector check would otherwise call the network with an invented token and show "Failed")
google.GoogleAccounts.access_token = lambda self, email, *a, **k: "demo-access-token"  # type: ignore[method-assign]
google.GoogleAccounts = lambda *a, **k: accounts  # type: ignore[assignment,misc]

for cls in (sandbox.Sandbox, browser.HeadlessBrowser):
    cls.stop = lambda self: None  # type: ignore[method-assign]
    cls.stop_idle = lambda self, *a: False  # type: ignore[method-assign]
# the status is a fixed, invented "running" one: the real one asks the person's own Docker about its real containers
sandbox.Sandbox.start = lambda self: None  # type: ignore[method-assign]
sandbox.Sandbox.status = lambda self: {"dockerUp": True, "sandbox": "running", "proxy": "running", "since": time.time() - 5400, "mode": self.mode(), "workFolder": str(self.work)}  # type: ignore[method-assign]
server.main()
