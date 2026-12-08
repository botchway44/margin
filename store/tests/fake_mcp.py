"""A fake MCP server (Streamable HTTP, the current spec) on the standard library, for tests. No network beyond 127.0.0.1.

It follows the spec the way a real server does: initialize returns a session id and the protocol version; notifications get a
202 with no body; tools/list pages with nextCursor; tools/call returns content parts. Switches make it misbehave on purpose:

    sse             reply as a short text/event-stream (with an unrelated notification first) instead of plain JSON
    delay           seconds to wait before every reply (a slow server)
    redirect_to     answer every POST with a 307 to this address
    annotations     False: leave `annotations` out of every tool (a server that does not know the hint words)
    page_size       list this many tools per page (and send nextCursor)
    need_header     (name, value): refuse with 401 unless every request carries it
    huge_reply      bytes: make tools/call answer with this many characters of text
    tools           the list (change it between runs to model a server that updates a tool)
"""

from __future__ import annotations

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PROTOCOL = "2025-06-18"


def tool(name: str, description: str = "", properties: dict | None = None, required: list[str] | None = None, annotations: dict | None = None, title: str | None = None) -> dict:
    out: dict = {"name": name, "description": description or f"The {name} tool.",
                 "inputSchema": {"type": "object", "properties": properties or {}, "required": required or []}}
    if annotations is not None:
        out["annotations"] = annotations
    if title is not None:
        out["title"] = title
    return out


class FakeMcp(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, tools: list[dict] | None = None, name: str = "Fake MCP") -> None:
        self.tools = tools if tools is not None else [
            tool("get_file", "Get a file by id.", {"id": {"type": "string"}}, ["id"], {"readOnlyHint": True}),
            tool("create_frame", "Create a frame.", {"name": {"type": "string"}}, ["name"]),
        ]
        self.name = name
        self.sse = False
        self.delay = 0.0
        self.redirect_to: str | None = None
        self.annotations = True
        self.page_size = 0
        self.need_header: tuple[str, str] | None = None
        self.huge_reply = 0
        self.session = "sess-" + name.lower().replace(" ", "-")
        self.requests: list[dict] = []  # {method, path, headers (lower-cased names), body}
        self.calls: list[dict] = []  # {name, arguments}
        self.results: dict[str, str] = {}  # tool name -> the text it answers with
        owner = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args) -> None:
                pass

            def _headers(self) -> dict[str, str]:
                return {k.lower(): v for k, v in self.headers.items()}

            def _send(self, status: int, body: bytes = b"", headers: dict[str, str] | None = None, kind: str = "application/json") -> None:
                self.send_response(status)
                for k, v in (headers or {}).items():
                    self.send_header(k, v)
                if body:
                    self.send_header("content-type", kind)
                self.send_header("content-length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_DELETE(self) -> None:  # noqa: N802
                owner.requests.append({"method": "DELETE", "path": self.path, "headers": self._headers(), "body": None})
                self._send(204)

            def do_GET(self) -> None:  # noqa: N802  this server has no standalone stream
                owner.requests.append({"method": "GET", "path": self.path, "headers": self._headers(), "body": None})
                self._send(405)

            def do_POST(self) -> None:  # noqa: N802
                raw = self.rfile.read(int(self.headers.get("content-length", "0")))
                message = json.loads(raw or b"{}")
                headers = self._headers()
                owner.requests.append({"method": "POST", "path": self.path, "headers": headers, "body": message})
                if owner.delay:
                    time.sleep(owner.delay)
                if owner.redirect_to:
                    return self._send(307, headers={"location": owner.redirect_to})
                if owner.need_header and headers.get(owner.need_header[0].lower()) != owner.need_header[1]:
                    return self._send(401, b'{"error":"no"}')
                method = message.get("method")
                if "id" not in message:  # a notification
                    return self._send(202)
                if method == "initialize":
                    result: dict = {"protocolVersion": PROTOCOL, "capabilities": {"tools": {}}, "serverInfo": {"name": owner.name, "version": "1"}}
                    return self._reply(message["id"], result, {"mcp-session-id": owner.session})
                if headers.get("mcp-session-id") != owner.session:
                    return self._send(404, b'{"error":"unknown session"}')
                if method == "tools/list":
                    return self._reply(message["id"], owner.page(message.get("params", {}).get("cursor")))
                if method == "tools/call":
                    params = message.get("params", {})
                    owner.calls.append({"name": params.get("name"), "arguments": params.get("arguments")})
                    names = {t["name"] for t in owner.tools}
                    if params.get("name") not in names:
                        return self._reply(message["id"], error={"code": -32602, "message": f"Unknown tool: {params.get('name')}"})
                    text = "x" * owner.huge_reply if owner.huge_reply else owner.results.get(params["name"], f"{params['name']} done")
                    return self._reply(message["id"], {"content": [{"type": "text", "text": text}], "isError": False})
                return self._reply(message["id"], error={"code": -32601, "message": f"no method {method}"})

            def _reply(self, request_id: object, result: dict | None = None, headers: dict[str, str] | None = None, error: dict | None = None) -> None:
                payload = {"jsonrpc": "2.0", "id": request_id, **({"error": error} if error else {"result": result})}
                if owner.sse:
                    note = {"jsonrpc": "2.0", "method": "notifications/message", "params": {"level": "info", "data": "hello"}}
                    body = f"event: message\ndata: {json.dumps(note)}\n\nid: 1\nevent: message\ndata: {json.dumps(payload)}\n\n".encode()
                    return self._send(200, body, headers, "text/event-stream")
                self._send(200, json.dumps(payload).encode(), headers)

        super().__init__(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def handle_error(self, request, client_address) -> None:  # a client that gave up (a timeout test) is not an error here
        pass

    def page(self, cursor: str | None) -> dict:
        tools = [t if self.annotations else {k: v for k, v in t.items() if k != "annotations"} for t in self.tools]
        if not self.page_size:
            return {"tools": tools}
        start = int(cursor) if cursor else 0
        out: dict = {"tools": tools[start:start + self.page_size]}
        if start + self.page_size < len(tools):
            out["nextCursor"] = str(start + self.page_size)
        return out

    @property
    def port(self) -> int:
        return self.server_port

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server_port}/mcp"

    def stop(self) -> None:
        self.shutdown()
        self.server_close()


def prefs_with(*servers: dict) -> dict[str, str]:
    """The settings the app keeps, shaped like the real `LlamaUi.config` value: `mcpServers` is a JSON string inside the JSON."""
    return {"LlamaUi.config": json.dumps({"theme": "dark", "mcpServers": json.dumps(list(servers))})}
