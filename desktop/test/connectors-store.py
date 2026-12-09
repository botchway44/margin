"""The chat store for desktop/test/connectors.mjs, with a Google that is entirely fake: an in-memory Keychain (the owner's real Keychain is
never touched), the token and revoke endpoints pointed at a fake on 127.0.0.1 (FAKE_GOOGLE_PORT), and two accounts already connected:
ana@example.com (token accepted) and old@example.com (the fake answers invalid_grant, so she shows as Sign-in expired).
Run from store/ as `uv run python <this file> --port ... <the usual chatstore flags>`."""

import json
import os
import sys

import chatstore.server as server
from chatstore.google import Endpoints, GoogleAccounts
from chatstore.keychain import MemoryKeychain

HOST = f"127.0.0.1:{os.environ['FAKE_GOOGLE_PORT']}"
CLIENT_ID = "fake-123.apps.googleusercontent.com"
CLIENT = {"installed": {"client_id": CLIENT_ID, "project_id": "fake-project", "client_secret": "fake-secret-1", "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                        "token_uri": "https://oauth2.googleapis.com/token", "auth_provider_x509_cert_url": "https://www.googleapis.com/oauth2/v1/certs",
                        "redirect_uris": ["http://localhost"]}}

google = GoogleAccounts(MemoryKeychain(), Endpoints(token=f"http://{HOST}/token", revoke=f"http://{HOST}/revoke"), test_hosts={HOST})
google.set_client(json.dumps(CLIENT))
google.connect("ana@example.com", "rt-ana-0001", ["gmail", "calendar"], CLIENT_ID)
google.connect("old@example.com", "rt-old-0001", ["gmail"], CLIENT_ID)
server.GoogleAccounts = lambda *args, **kwargs: google  # the one place main() makes it
sys.argv = ["chatstore", *sys.argv[1:]]
server.main()
