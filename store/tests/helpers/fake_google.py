"""A stand-in for Google's sign-in, token, Gmail and Calendar endpoints, on a real local port (tests and the local check).

It remembers what it was asked (`requests`), so a test can prove what went over the wire (and that no token was in a URL).
"""

from __future__ import annotations

import base64
import hashlib
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlencode, urlparse

from fake_sheets import FakeSheet, handle_sheets, write_cells


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


class FakeGoogle:
    def __init__(self, port: int = 0) -> None:
        self.refresh_tokens: dict[str, str] = {}  # refresh token -> email
        self.access_tokens: dict[str, str] = {}  # access token -> email
        self.revoked: set[str] = set()
        self.expires_in = 3600
        self.minted = 0
        self.mail: dict[str, list[dict]] = {}  # email -> gmail API message resources
        self.events: dict[str, list[dict]] = {}
        self.drive: dict[str, dict[str, dict]] = {}  # email -> file id -> {"meta": Drive file resource, "content": bytes (export or media)}
        self.contacts: dict[str, list[dict]] = {}  # email -> People API person resources
        self.task_lists: dict[str, list[dict]] = {}  # email -> [{"id", "title", "tasks": [Tasks API task resources]}]
        self.sheets: dict[str, dict[str, FakeSheet]] = {}  # email -> spreadsheet id -> a spreadsheet (fake_sheets.py)
        self.failures: dict[str, list[tuple[int, dict]]] = {}  # URL path prefix -> answers to give (status, body) instead of the real one, once each, in order
        self.requests: list[dict] = []
        self.codes: dict[str, dict] = {}
        self.refresh_delay: dict[str, float] = {}  # email -> seconds the token endpoint waits before answering a refresh
        self.sign_in_as = "me@x.com"
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args: object) -> None:  # silence
                pass

            def _json(self, status: int, body: object) -> None:
                data = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _raw(self, status: int, data: bytes, content_type: str = "text/plain") -> None:
                self.send_response(status)
                self.send_header("content-type", content_type)
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _form(self) -> dict[str, str]:
                raw = self.rfile.read(int(self.headers.get("content-length", 0))).decode()
                return {k: v[0] for k, v in parse_qs(raw).items()}

            def do_GET(self) -> None:
                url = urlparse(self.path)
                query = {k: v[0] for k, v in parse_qs(url.query).items()}
                if url.path == "/__state":  # test control (no token): what a spreadsheet holds and every write it received. Only a spec that started this fake on its own port uses it.
                    sheet = outer.sheets.get(query.get("email", ""), {}).get(query.get("ssid", ""))
                    if sheet is None:
                        return self._json(404, {})
                    return self._json(200, {"writes": sheet.writes, "tabs": {t.title: t.data for t in sheet.tabs}, "underlying": {t.title: {f"{r},{c}": v for (r, c), v in t.underlying.items()} for t in sheet.tabs}})
                outer.requests.append({"method": "GET", "path": url.path, "query": query, "auth": self.headers.get("authorization", "")})
                if url.path == "/auth":  # the consent page: "the person" agrees at once and Google redirects back
                    code = f"code-{len(outer.codes) + 1}"
                    outer.codes[code] = {"challenge": query.get("code_challenge"), "method": query.get("code_challenge_method"), "redirect": query.get("redirect_uri"),
                                         "client_id": query.get("client_id"), "scope": query.get("scope"), "email": outer.sign_in_as}
                    self.send_response(302)
                    self.send_header("location", f"{query['redirect_uri']}?{urlencode({'code': code, 'state': query.get('state', '')})}")
                    self.end_headers()
                    return
                email = outer.access_tokens.get(self.headers.get("authorization", "").removeprefix("Bearer "))
                if email is None:
                    return self._json(401, {"error": {"message": "bad token"}})
                parts = url.path.split("/")
                for prefix, queue in outer.failures.items():
                    if url.path.startswith(prefix) and queue:
                        status, body = queue.pop(0)
                        return self._json(status, body)
                if url.path.startswith("/v4/spreadsheets/"):
                    return handle_sheets(self, outer.sheets.get(email, {}), url.path, parse_qs(url.query))
                if url.path == "/gmail/v1/users/me/messages":
                    wanted = query.get("q", "")
                    found = [m for m in outer.mail.get(email, []) if wanted in json.dumps(m)][: int(query.get("maxResults", "10"))]
                    return self._json(200, {"messages": [{"id": m["id"], "threadId": m["id"]} for m in found]})
                if len(parts) == 7 and parts[:5] == ["", "gmail", "v1", "users", "me"] and parts[5] == "messages":
                    message = next((m for m in outer.mail.get(email, []) if m["id"] == parts[6]), None)
                    if message is None:
                        return self._json(404, {"error": {"message": "not found"}})
                    if query.get("format") == "metadata":
                        wanted = set(self.path.split("metadataHeaders=")[1:]) and {h.split("&")[0] for h in self.path.split("metadataHeaders=")[1:]}
                        headers = [h for h in message["payload"]["headers"] if h["name"] in wanted]
                        return self._json(200, {"id": message["id"], "snippet": message.get("snippet", ""), "payload": {"headers": headers}})
                    return self._json(200, message)
                if url.path == "/calendar/v3/calendars/primary/events":
                    return self._json(200, {"items": outer.events.get(email, [])})
                if url.path == "/drive/v3/files":
                    return self._json(200, {"files": [f["meta"] for f in outer.drive.get(email, {}).values()][: int(query.get("pageSize", "10"))]})
                if len(parts) >= 5 and parts[:4] == ["", "drive", "v3", "files"]:
                    entry = outer.drive.get(email, {}).get(parts[4])
                    if entry is None:
                        return self._json(404, {"error": {"message": "not found"}})
                    if len(parts) == 6 and parts[5] == "export":
                        return self._raw(200, entry["content"])
                    if query.get("alt") == "media":
                        return self._raw(200, entry["content"])
                    return self._json(200, entry["meta"])
                if url.path == "/v1/people:searchContacts":
                    wanted = query.get("query", "").lower()
                    found = [p for p in outer.contacts.get(email, []) if wanted in json.dumps(p).lower()][: int(query.get("pageSize", "10"))]
                    return self._json(200, {"results": [{"person": p} for p in found]})
                if url.path == "/tasks/v1/users/@me/lists":
                    return self._json(200, {"items": [{"id": t["id"], "title": t["title"]} for t in outer.task_lists.get(email, [])]})
                if len(parts) == 6 and parts[:4] == ["", "tasks", "v1", "lists"] and parts[5] == "tasks":
                    task_list = next((t for t in outer.task_lists.get(email, []) if t["id"] == parts[4]), None)
                    if task_list is None:
                        return self._json(404, {"error": {"message": "not found"}})
                    items = [t for t in task_list["tasks"] if query.get("showCompleted") == "true" or t.get("status") != "completed"]
                    return self._json(200, {"items": items[: int(query.get("maxResults", "20"))]})
                self._json(404, {"error": {"message": "no such endpoint"}})

            def _sheets_write(self, url) -> None:
                """POST /v4/spreadsheets/<id>/values:batchUpdate: a JSON body, with the account's bearer token."""
                raw = self.rfile.read(int(self.headers.get("content-length", 0)))
                body = json.loads(raw) if raw else {}
                outer.requests.append({"method": "POST", "path": url.path, "json": body, "auth": self.headers.get("authorization", ""), "content_type": self.headers.get("content-type", "")})
                email = outer.access_tokens.get(self.headers.get("authorization", "").removeprefix("Bearer "))
                if email is None:
                    return self._json(401, {"error": {"message": "bad token"}})
                for prefix, queue in outer.failures.items():
                    if url.path.startswith(prefix) and queue:
                        status, answer = queue.pop(0)
                        return self._json(status, answer)
                parts = url.path.split("/")
                sheet = outer.sheets.get(email, {}).get(unquote(parts[3]))
                if sheet is None or len(parts) != 5 or parts[4] != "values:batchUpdate":
                    return self._json(404, {"error": {"message": "no such endpoint", "status": "NOT_FOUND"}})
                self._json(*write_cells(sheet, body))

            def do_POST(self) -> None:
                url = urlparse(self.path)
                if url.path == "/__edit":  # test control: someone else types into a cell {email, ssid, tab, row, col, value}
                    item = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))))
                    tab = next(t for t in outer.sheets[item["email"]][item["ssid"]].tabs if t.title == item["tab"])
                    tab.data[item["row"]][item["col"]] = item["value"]
                    tab.underlying.pop((item["row"], item["col"]), None)
                    return self._json(200, {})
                if url.path.startswith("/v4/spreadsheets/"):
                    return self._sheets_write(url)
                form = self._form()
                outer.requests.append({"method": "POST", "path": url.path, "form": {k: v for k, v in form.items() if k not in ("refresh_token", "code", "code_verifier", "client_secret", "token")},
                                       "has_secret": "client_secret" in form})
                if url.path == "/revoke":
                    outer.revoked.add(form.get("token", ""))
                    outer.refresh_tokens.pop(form.get("token", ""), None)
                    return self._json(200, {})
                if url.path != "/token":
                    return self._json(404, {})
                if form.get("grant_type") == "refresh_token":
                    email = outer.refresh_tokens.get(form.get("refresh_token", ""))
                    if email is None:
                        return self._json(400, {"error": "invalid_grant", "error_description": "Token has been expired or revoked."})
                    time.sleep(outer.refresh_delay.get(email, 0.0))
                    outer.minted += 1
                    token = f"at-{outer.minted}"
                    outer.access_tokens[token] = email
                    return self._json(200, {"access_token": token, "expires_in": outer.expires_in, "token_type": "Bearer"})
                if form.get("grant_type") == "authorization_code":
                    grant = outer.codes.pop(form.get("code", ""), None)
                    if grant is None or grant["redirect"] != form.get("redirect_uri"):
                        return self._json(400, {"error": "invalid_grant"})
                    if grant["method"] != "S256" or b64(hashlib.sha256(form.get("code_verifier", "").encode()).digest()) != grant["challenge"]:
                        return self._json(400, {"error": "invalid_grant", "error_description": "bad PKCE verifier"})
                    email = grant["email"]
                    refresh = f"rt-{email}-{len(outer.refresh_tokens) + 1}"
                    outer.refresh_tokens[refresh] = email
                    outer.minted += 1
                    token = f"at-{outer.minted}"
                    outer.access_tokens[token] = email
                    claims = b64(json.dumps({"email": email, "email_verified": True}).encode())
                    return self._json(200, {"access_token": token, "refresh_token": refresh, "expires_in": 3600, "scope": grant["scope"], "token_type": "Bearer",
                                            "id_token": f"{b64(b'{}')}.{claims}.sig"})
                self._json(400, {"error": "unsupported_grant_type"})

        self.server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    @property
    def host(self) -> str:
        return f"127.0.0.1:{self.server.server_port}"

    @property
    def base(self) -> str:
        return f"http://{self.host}"

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()

    def id_token(self, **claims: object) -> str:
        return f"{b64(b'{}')}.{b64(json.dumps(claims).encode())}.sig"

    def add_account(self, email: str, refresh_token: str | None = None) -> str:
        token = refresh_token or f"rt-{email}"
        self.refresh_tokens[token] = email
        return token


def text_message(mid: str, sender: str, subject: str, body: str, snippet: str = "") -> dict:
    return {"id": mid, "snippet": snippet or body[:40], "payload": {"mimeType": "text/plain", "headers": [
        {"name": "From", "value": sender}, {"name": "Subject", "value": subject}, {"name": "Date", "value": "Sun, 6 Dec 2026 09:00:00 +0000"}, {"name": "To", "value": "me@x.com"}],
        "body": {"data": b64(body.encode())}}}
