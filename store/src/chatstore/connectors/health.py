"""One health check for every connector the Connectors page lists (a Google account, an MCP server): `check_all()` answers with a
status in the plan's six words, when it was checked and one plain sentence. GET /api/connectors/health returns it.

    connected        the last check passed
    sign_in_expired  the sign-in or key was refused           -> Reconnect
    not_responding   no answer in time, or no network          -> Try again
    needs_setup      the Google client file is missing, or a header the server needs is empty -> Set up
    stopped          the person turned it off                  -> Turn on
    failed           an answer the app cannot read             -> Details

The answer is kept 60 s (the same as the tool listing), so opening the page twice asks nobody twice. Nothing here runs in the
background: the page asks when it opens and every 5 minutes while it is open. A secret (a header value, a token) is never in a
reply or a message. A server that only works in chat (a WebSocket or an older /sse one) cannot be checked from here, so it has no entry.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor

from ..google import GoogleAccounts, GoogleError
from ..toolsources.mcp import McpServer, parse_servers, transport_of
from ..toolsources.mcp_client import CONNECT_SECONDS, McpClient, McpError, Resolver, system_resolver

STATUSES = ("connected", "sign_in_expired", "not_responding", "needs_setup", "stopped", "failed")
CACHE_SECONDS = 60.0


def _result(connector_id: str, status: str, message: str, at: float) -> dict:
    return {"id": connector_id, "status": status, "checkedAt": at, "message": message}


class HealthChecker:
    def __init__(self, google: GoogleAccounts | None, read_prefs: Callable[[], dict[str, str]], blocked_ports: frozenset[int] = frozenset({8123, 8124}),
                 resolver: Resolver = system_resolver, clock: Callable[[], float] = time.time, seconds: float = CONNECT_SECONDS,
                 cache_seconds: float = CACHE_SECONDS) -> None:
        self.google = google
        self.read_prefs = read_prefs
        self.blocked_ports = blocked_ports
        self.resolver = resolver
        self.clock = clock
        self.seconds = seconds
        self.cache_seconds = cache_seconds
        self._cache: dict[str, dict] = {}
        self._lock = threading.Lock()

    # ---- one connector ------------------------------------------------------------------------

    def _google_account(self, email: str, needs_reconnect: bool, configured: bool) -> tuple[str, str]:
        if needs_reconnect:
            return "sign_in_expired", "Google no longer accepts this sign-in. Sign in again."
        if not configured:
            return "needs_setup", "The Google client file is missing. Upload it to use this account."
        assert self.google is not None
        try:
            self.google.access_token(email)
        except GoogleError as error:
            if error.reconnect:
                return "sign_in_expired", "Google no longer accepts this sign-in. Sign in again."
            if str(error).startswith("could not reach Google"):
                return "not_responding", "Google did not answer. Check the internet connection and try again."
            return "failed", "Google gave an answer the app could not use."
        return "connected", "Signed in and working."

    @staticmethod
    def _mcp(server: McpServer, seconds: float, blocked: frozenset[int], resolver: Resolver) -> tuple[str, str]:
        if not server.enabled:
            return "stopped", "You turned this off."
        if any(not value.strip() for value in server.headers.values()):
            return "needs_setup", "A sign-in detail this server needs is empty. Fill it in."
        client = McpClient(server.url, server.headers, blocked, resolver)
        try:
            client.open(seconds)
        except McpError as error:
            if error.kind == "auth":
                return "sign_in_expired", "The server refused the sign-in details. Update them."
            if error.kind == "network":
                return "not_responding", "The server did not answer in time. Try again."
            return "failed", "The server answered in a way the app could not read."
        finally:
            client.close()
        return "connected", "The server answered."

    # ---- all ----------------------------------------------------------------------------------

    def _jobs(self) -> list[tuple[str, Callable[[], tuple[str, str]]]]:
        jobs: list[tuple[str, Callable[[], tuple[str, str]]]] = []
        google = self.google
        if google is not None:
            configured = google.client_info().get("configured") is True
            accounts = google.accounts()
            if not accounts and not configured:
                jobs.append(("google", lambda: ("needs_setup", "Upload the Google client file to connect an account.")))
            for a in accounts:
                jobs.append((f"google:{a['email']}", lambda a=a, c=configured: self._google_account(a["email"], a["needsReconnect"], c)))
        for server in parse_servers(self.read_prefs(), include_off=True):
            if transport_of(server.url) != "streamable_http":
                continue
            jobs.append((f"mcp:{server.id}", lambda s=server: self._mcp(s, self.seconds, self.blocked_ports, self.resolver)))
        return jobs

    def _fresh(self, connector_id: str) -> dict | None:
        with self._lock:
            hit = self._cache.get(connector_id)
        return hit if hit is not None and self.clock() - hit["checkedAt"] < self.cache_seconds else None

    def _run(self, connector_id: str, work: Callable[[], tuple[str, str]]) -> dict:
        status, message = work()
        out = _result(connector_id, status, message, self.clock())
        with self._lock:
            self._cache[connector_id] = out
        return out

    def check_all(self, fresh: bool = False) -> list[dict]:
        """Every connector's status. `fresh` ignores the 60 s answer (the person pressed Try again)."""
        jobs = self._jobs()
        with self._lock:
            for gone in set(self._cache) - {i for i, _ in jobs}:
                del self._cache[gone]
        if not jobs:
            return []
        with ThreadPoolExecutor(max_workers=min(8, len(jobs))) as pool:
            return list(pool.map(lambda job: (None if fresh else self._fresh(job[0])) or self._run(*job), jobs))

    def check(self, connector_id: str) -> dict | None:
        for job_id, work in self._jobs():
            if job_id == connector_id:
                return self._fresh(job_id) or self._run(job_id, work)
        return None
