"""A small MCP client for the store, standard library only: the Streamable HTTP transport (JSON or event-stream replies).

Why it lives here and not in the page: a scheduled task runs with the app closed, and the store already enforces everything else.
What it does NOT do: WebSocket, the older two-endpoint SSE transport, or local commands (stdio). Those are chat-only.

Rules, all enforced here and never left to the caller:
  * only http and https, no redirects at all, fixed time limits, the reply is cut off at MAX_REPLY bytes;
  * the address rule (SSRF): an IP address or `localhost` that the person typed is theirs to choose; a NAME must resolve only to
    public internet addresses, and we connect to the address we checked (never resolving the name a second time);
  * Margin's own ports are never reached, whatever the address says;
  * headers come from the caller (the store's own copy of the server's settings), are never put in an error, and never logged.
"""

from __future__ import annotations

import http.client
import ipaddress
import json
import socket
import ssl
import time
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlsplit

from ..egress_proxy import embedded_ipv4, is_public

MAX_REPLY = 1024 * 1024
MAX_ARGS = 256 * 1024
MAX_PAGES = 10
CONNECT_SECONDS = 10.0
PROTOCOL = "2025-06-18"
KNOWN_PROTOCOLS = {"2025-06-18", "2025-03-26", "2024-11-05"}
OWN_HEADERS = {"host", "content-length", "content-type", "accept", "mcp-session-id", "mcp-protocol-version", "connection", "transfer-encoding", "upgrade", "user-agent"}
MAX_HEADERS = 20

Resolver = Callable[[str, int], list[str]]


class McpError(Exception):
    """Something the person can be told in plain words: the server could not be used, and why.
    `kind` says which sort, for the health check: "network" (no answer in time, could not connect, server error), "auth" (it refused our key)
    or "failed" (anything else: a reply the app cannot read, a refused address)."""

    def __init__(self, message: str, kind: str = "failed") -> None:
        super().__init__(message)
        self.kind = kind


def system_resolver(host: str, port: int) -> list[str]:
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as error:
        raise McpError(f"could not find the address of {host}", kind="network") from error
    return list(dict.fromkeys(str(i[4][0]) for i in infos))


@dataclass(frozen=True)
class Target:
    host: str
    address: str
    port: int
    tls: bool
    path: str  # path and query, as typed


def _plain_address(text: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        address = ipaddress.ip_address(text.split("%")[0])
    except ValueError:
        return None
    if address.version == 6:
        inner = embedded_ipv4(address)  # judge the IPv4 address hidden inside ::ffff:a.b.c.d and the like
        return inner if inner is not None else address
    return address


def resolve_target(url: str, resolver: Resolver, blocked_ports: frozenset[int]) -> Target:
    """Where to connect, or McpError. See the address rule in the module note."""
    parts = urlsplit(url.strip())
    if parts.scheme not in ("http", "https"):
        raise McpError("only http and https addresses can be used in a task")
    host = (parts.hostname or "").rstrip(".")
    if not host:
        raise McpError("the server address has no host name")
    try:
        port = parts.port or (443 if parts.scheme == "https" else 80)
    except ValueError as error:
        raise McpError("the server address has a bad port") from error
    literal = _plain_address(host)
    if literal is not None:
        address = host
        local = not is_public(str(literal))
    elif host.lower() == "localhost":
        addresses = resolver(host, port)
        inner = [_plain_address(a) for a in addresses]
        if not addresses or not all(a is not None and a.is_loopback for a in inner):
            raise McpError("localhost does not point at this machine here, so it was not used")
        address, local = addresses[0], True
    else:
        addresses = resolver(host, port)
        if not addresses:
            raise McpError(f"could not find the address of {host}", kind="network")
        for a in addresses:
            if not is_public(a):
                raise McpError(f"{host} points to {a}, which is not a public internet address, so it was not used")
        address, local = addresses[0], False
    if local and port in blocked_ports:
        raise McpError("that address is one of Margin's own ports, so it was not used")
    path = parts.path or "/"
    return Target(host, address, port, parts.scheme == "https", path + (f"?{parts.query}" if parts.query else ""))


def result_text(result: dict) -> tuple[str, bool]:
    """What a tool answered, as text for the model: text parts as they are; anything else is one plain line (never a file or a picture)."""
    lines: list[str] = []
    content = result.get("content")
    for part in content if isinstance(content, list) else []:
        kind = part.get("type") if isinstance(part, dict) else None
        if kind == "text" and isinstance(part.get("text"), str):
            lines.append(part["text"])
        elif kind == "image":
            lines.append("[an image was returned and left out]")
        elif kind == "audio":
            lines.append("[audio was returned and left out]")
        else:
            lines.append("[a file or other item was returned and left out]")
    structured = result.get("structuredContent")
    if not lines and isinstance(structured, dict):
        lines.append(json.dumps(structured))
    return ("\n".join(lines) if lines else "(the tool returned nothing)"), result.get("isError") is not True


class McpClient:
    def __init__(self, url: str, headers: dict[str, str], blocked_ports: frozenset[int], resolver: Resolver = system_resolver) -> None:
        self.url = url
        self.headers = {k: v for k, v in list(headers.items())[:MAX_HEADERS] if isinstance(k, str) and isinstance(v, str) and k.lower() not in OWN_HEADERS and not any(c in k + v for c in "\r\n")}
        self.blocked_ports = blocked_ports
        self.resolver = resolver
        self.session: str | None = None
        self.protocol = PROTOCOL
        self._id = 0
        self._target: Target | None = None
        self._initialized = False

    # ---- one request ----------------------------------------------------------------------------

    def _connection(self, target: Target, deadline: float) -> http.client.HTTPConnection:
        wait = max(0.1, min(CONNECT_SECONDS, deadline - time.monotonic()))
        try:
            sock = socket.create_connection((target.address, target.port), timeout=wait)  # the address we checked, not the name again
            if target.tls:
                sock = ssl.create_default_context().wrap_socket(sock, server_hostname=target.host)
        except ssl.SSLError as error:
            raise McpError(f"could not make a secure connection to {target.host} ({error.reason or 'certificate problem'})") from error
        except (TimeoutError, socket.timeout) as error:
            raise McpError(f"could not connect to {target.host}:{target.port} (no answer in {int(wait)} seconds)", kind="network") from error
        except OSError as error:
            raise McpError(f"could not connect to {target.host}:{target.port} ({error.strerror or 'connection refused'})", kind="network") from error
        connection = http.client.HTTPConnection(target.host, target.port)
        connection.sock = sock
        return connection

    def _remaining(self, deadline: float, seconds: float) -> float:
        left = deadline - time.monotonic()
        if left <= 0:
            raise McpError(f"did not answer in {seconds:g} seconds", kind="network")
        return left

    def _post(self, body: dict, seconds: float, want: int | None) -> tuple[dict | None, http.client.HTTPResponse | None]:
        """Send one JSON-RPC message. Returns the reply message with the given id (None for a notification) and the response."""
        deadline = time.monotonic() + seconds
        if self._target is None:
            self._target = resolve_target(self.url, self.resolver, self.blocked_ports)
        target = self._target
        payload = json.dumps(body).encode()
        headers = {**self.headers, "content-type": "application/json", "accept": "application/json, text/event-stream", "user-agent": "Margin"}
        if self.session:
            headers["mcp-session-id"] = self.session
            headers["mcp-protocol-version"] = self.protocol
        connection = self._connection(target, deadline)
        try:
            connection.sock.settimeout(self._remaining(deadline, seconds))
            connection.request("POST", target.path, payload, headers)
            response = connection.getresponse()
            self._check_status(response.status)
            if want is None:
                response.read(MAX_REPLY)
                return None, response
            return self._read_message(connection, response, want, deadline, seconds), response
        except (TimeoutError, socket.timeout) as error:
            raise McpError(f"did not answer in {seconds:g} seconds", kind="network") from error
        except (http.client.HTTPException, OSError) as error:
            raise McpError(f"the connection broke ({type(error).__name__})", kind="network") from error
        finally:
            connection.close()

    @staticmethod
    def _check_status(status: int) -> None:
        if 300 <= status < 400:
            raise McpError("the server tried to send us somewhere else (a redirect), so we stopped")
        if status in (401, 403):
            raise McpError(f"the server would not let us in (it said {status}): check the sign-in details in its settings", kind="auth")
        if status >= 400:
            raise McpError(f"the server gave an error (it said {status})", kind="network" if status >= 500 else "failed")

    def _read_message(self, connection: http.client.HTTPConnection, response: http.client.HTTPResponse, want: int, deadline: float, seconds: float) -> dict:
        kind = (response.getheader("content-type") or "").split(";")[0].strip().lower()
        buffer = b""
        done = False
        while not done:
            wait = self._remaining(deadline, seconds)
            if connection.sock is not None:  # a server that closes after its reply has already let go of the socket
                connection.sock.settimeout(wait)
            chunk = response.read1(8192) if hasattr(response, "read1") else response.read(8192)
            if not chunk:
                done = True
            buffer += chunk
            if len(buffer) > MAX_REPLY:
                raise McpError("the server's reply is too big, so it was not used")
            if kind == "text/event-stream":
                found = self._from_events(buffer, want, final=done)
                if found is not None:
                    return found
        if kind == "text/event-stream":
            raise McpError("the server's reply did not contain an answer")
        try:
            data = json.loads(buffer.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise McpError("the server did not answer like an MCP server") from error
        for message in data if isinstance(data, list) else [data]:
            if isinstance(message, dict) and message.get("id") == want:
                return message
        raise McpError("the server's reply was not an answer to our question")

    @staticmethod
    def _from_events(buffer: bytes, want: int, final: bool) -> dict | None:
        text = buffer.decode("utf-8", "replace").replace("\r\n", "\n").replace("\r", "\n")
        events = text.split("\n\n")
        if not final:
            events = events[:-1]  # the last one may be half-read
        for event in events:
            data = "\n".join(line[5:].lstrip(" ") for line in event.split("\n") if line.startswith("data:"))
            if not data:
                continue
            try:
                message = json.loads(data)
            except json.JSONDecodeError:
                continue
            if isinstance(message, dict) and message.get("id") == want and ("result" in message or "error" in message):
                return message
        return None

    def _rpc(self, method: str, params: dict, seconds: float) -> dict:
        self._id += 1
        message, _ = self._post({"jsonrpc": "2.0", "id": self._id, "method": method, "params": params}, seconds, self._id)
        if message is None:
            raise McpError("the server did not answer")
        return message

    # ---- the protocol ---------------------------------------------------------------------------

    def open(self, seconds: float) -> None:
        if self._initialized:
            return
        began = time.monotonic()
        self._id += 1
        message, response = self._post({"jsonrpc": "2.0", "id": self._id, "method": "initialize",
                                        "params": {"protocolVersion": PROTOCOL, "capabilities": {}, "clientInfo": {"name": "Margin", "version": "1"}}}, seconds, self._id)
        result = message.get("result") if message else None
        if not isinstance(result, dict):
            raise McpError("the server did not start a session")
        agreed = result.get("protocolVersion")
        self.protocol = agreed if agreed in KNOWN_PROTOCOLS else PROTOCOL
        self.session = response.getheader("mcp-session-id") if response is not None else None
        self._initialized = True
        self._post({"jsonrpc": "2.0", "method": "notifications/initialized"}, max(1.0, seconds - (time.monotonic() - began)), None)

    def list_tools(self, seconds: float) -> list[dict]:
        """Every tool the server lists (it may send them in pages), as the server wrote them."""
        began = time.monotonic()
        self.open(seconds)
        tools: list[dict] = []
        cursor: str | None = None
        for _ in range(MAX_PAGES):
            left = max(1.0, seconds - (time.monotonic() - began))
            message = self._rpc("tools/list", {"cursor": cursor} if cursor else {}, left)
            if "error" in message:
                raise McpError(f"the server could not list its tools: {self._error_text(message)}")
            result = message.get("result")
            if not isinstance(result, dict) or not isinstance(result.get("tools"), list):
                raise McpError("the server's list of tools was not in the expected shape")
            tools += [t for t in result["tools"] if isinstance(t, dict)]
            cursor = result.get("nextCursor") if isinstance(result.get("nextCursor"), str) else None
            if not cursor:
                break
        return tools

    @staticmethod
    def _error_text(message: dict) -> str:
        error = message.get("error")
        text = error.get("message") if isinstance(error, dict) else None
        return str(text)[:200] if text else "no reason given"

    def call_tool(self, name: str, args: dict, seconds: float) -> tuple[str, bool]:
        """(text for the model, ok). Raises McpError when the server could not be used at all."""
        if len(json.dumps(args)) > MAX_ARGS:
            return f"The arguments are too big to send ({len(json.dumps(args)) // 1024} KB, the limit is {MAX_ARGS // 1024} KB).", False
        began = time.monotonic()
        self.open(seconds)
        message = self._rpc("tools/call", {"name": name, "arguments": args}, max(1.0, seconds - (time.monotonic() - began)))
        if "error" in message:
            return f"The server said: {self._error_text(message)}", False
        result = message.get("result")
        if not isinstance(result, dict):
            return "The server's answer was not in the expected shape.", False
        return result_text(result)

    def close(self) -> None:
        """End the session politely. Never fails."""
        if self.session is None or self._target is None:
            return
        try:
            connection = self._connection(self._target, time.monotonic() + 3)
            try:
                connection.request("DELETE", self._target.path, headers={**self.headers, "mcp-session-id": self.session, "mcp-protocol-version": self.protocol, "user-agent": "Margin"})
                connection.getresponse().read(1024)
            finally:
                connection.close()
        except (McpError, OSError, http.client.HTTPException):
            pass
        self.session = None
        self._initialized = False
