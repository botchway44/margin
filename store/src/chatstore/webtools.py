"""Cheap text-only web tools for the model: read a page, search the web. No browser.

Page text is written by strangers, so every answer starts with UNTRUSTED (the same marker the browser tools use).

fetch() and search() go out through Fetcher, which applies the same rules as the sandbox's egress proxy and
REUSES its address check (egress_proxy.is_public / PORTS):
  - http and https only, port 80 and 443 only, no user:password@ in the address;
  - the name is looked up HERE and every address must be public (one bad address among several refuses);
  - the connection goes to the address that was checked, never to the name again (https still verifies the
    certificate against the name);
  - at most 3 redirects, each one checked again; 10 s for the whole request; 2 MB read at most;
  - only text/html, text/plain, JSON and XML/RSS/Atom come back.
The checks are injectable (Fetcher(public=..., ports=...)) so a test can reach a fake server on 127.0.0.1; search() and a
fetch() with no switch always use the strict production Fetcher (the store's fetch route passes the local-addresses switch, below).
The one exception is a search engine the person set up themselves (pref Margin.searchUrl, e.g. a SearXNG on
their own machine): that URL alone is allowed to be private, because they chose it.

Local addresses (C-496, owner decision 2026-12-20): the model's fetch (only fetch, not search, not the sandbox, not the browsers) may read local
addresses on ANY port, Margin's own included, while "Let the browsers open local addresses" is ON (Fetcher(local=...), the store passes the live switch).
The classification is egress_local.classify (how the address is WRITTEN): a local literal, `localhost` or `*.localhost` is read as it is; a `*.local` name must
resolve only to local addresses; a public name that resolves to a local address stays refused. Link-local and cloud metadata, 0.0.0.0, multicast and reserved
ranges, user:password@ and non-http schemes stay refused whatever the switch says. A public address never redirects into a local one. With the switch off
(or no switch given) the rules above are unchanged.
"""

from __future__ import annotations

import http.client
import json
import os
import socket
import ssl
import time
from collections.abc import Callable
from html.parser import HTMLParser
from urllib.parse import parse_qs, quote, urlencode, urljoin, urlparse

from .connectors.web import UNTRUSTED
from .digest import CHAT_CLIP, clip_with_ref, html_to_text
from .egress_local import (
    LOCAL,
    LOCAL_NAME,
    NEVER,
    PUBLIC,
    classify,
    classify_ip,
    local_addresses,
)
from .egress_proxy import PORTS, is_public

USER_AGENT = "Margin/1.0 (+local assistant)"
MAX_REDIRECTS = 3
TIMEOUT = 10.0
MAX_BYTES = 2 * 1024 * 1024
TEXT_TYPES = ("text/html", "text/plain", "application/json", "application/xml", "text/xml", "application/rss+xml", "application/atom+xml")
SEARCH_URL_PREF = "Margin.searchUrl"
LOCAL_SEARCH_URL = "http://127.0.0.1:8888"  # the SearXNG Margin starts itself (desktop/services/controller.js, part "search")
BRAVE_HOST = "api.search.brave.com"
BRAVE_URL = f"https://{BRAVE_HOST}/res/v1/web/search"
BRAVE_KEYCHAIN = ("margin-search", "brave")  # (service, account): the key lives in the Keychain, never in the prefs file


class WebError(Exception):
    """A refusal or a failure, in words the model (and the person) can read."""


Resolver = Callable[[str, int], list[str]]


def system_resolve(host: str, port: int) -> list[str]:
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as error:
        raise WebError(f"{host} could not be found ({error})") from error
    return list(dict.fromkeys(str(i[4][0]) for i in infos))


EXTRA_CA_FILES = ("/opt/homebrew/etc/ca-certificates/cert.pem", "/usr/local/etc/ca-certificates/cert.pem", "/etc/ssl/cert.pem")


def tls_context() -> ssl.SSLContext:
    """The normal verifying context, plus the system bundles that exist: a Python built without the Mac's own
    certificates (some uv builds) otherwise fails every https site with "unable to get local issuer certificate"."""
    context = ssl.create_default_context()
    for path in EXTRA_CA_FILES:
        if os.path.isfile(path):
            try:
                context.load_verify_locations(cafile=path)
            except (OSError, ssl.SSLError):
                pass
    return context


class Page:
    def __init__(self, url: str, content_type: str, body: bytes, charset: str | None) -> None:
        self.url, self.content_type, self.body, self.charset = url, content_type, body, charset

    @property
    def text(self) -> str:
        for encoding in (self.charset, "utf-8"):
            if encoding:
                try:
                    return self.body.decode(encoding)
                except (LookupError, UnicodeDecodeError):
                    continue
        return self.body.decode("latin-1")


class Fetcher:
    def __init__(
        self,
        public: Callable[[str], bool] = is_public,
        ports: frozenset[int] | set[int] | None = None,
        resolve: Resolver = system_resolve,
        trusted: bool = False,
        local: Callable[[], bool] | None = None,
    ) -> None:
        """trusted=True skips the address and port rules (only for the person's own search engine).
        local: the live "Let the browsers open local addresses" switch; None means there is no such switch and the strict rules apply."""
        self.public, self.resolve, self.trusted, self.local = public, resolve, trusted, local
        self.ports = frozenset(PORTS if ports is None else ports)

    def check(self, url: str, allow_local: bool = True) -> tuple[str, str, int, str, str]:
        """(scheme, host, port, address to connect to, path) or WebError. allow_local is False after a public hop (a public page may not lead to a local one)."""
        parts = urlparse(url)
        if parts.scheme not in ("http", "https"):
            raise WebError("only http and https addresses can be read")
        if parts.username is not None or parts.password is not None:
            raise WebError("addresses with a user name or password are refused")
        host = (parts.hostname or "").rstrip(".")
        if not host:
            raise WebError("that address has no host")
        try:
            port = parts.port or (443 if parts.scheme == "https" else 80)
        except ValueError as error:
            raise WebError("that address has a bad port") from error
        local = self.local
        kind = PUBLIC if self.trusted or local is None else classify(host)
        if kind == NEVER:
            raise WebError(f"{host} is a cloud-metadata, link-local, wildcard or reserved address, which is never opened")
        if kind in (LOCAL, LOCAL_NAME):
            if not allow_local:
                raise WebError(f"{host} is a local address and a public page may not lead to one")
            if local is None or not local():
                raise WebError(f"{host} is a local address and local addresses are off. The person can turn them on in Settings > Tools > This is my own Mac (Let the browsers open local addresses)")
            if kind == LOCAL:
                addresses = local_addresses(host) or []
            else:
                addresses = self.resolve(host, port)
                for a in addresses:
                    if not self._is_local_ip(a):
                        raise WebError(f"{host} points at {a}, which is not a local address")
            if not addresses:
                raise WebError(f"{host} did not resolve")
            path = parts.path or "/"
            if parts.query:
                path += "?" + parts.query
            return parts.scheme, host, port, addresses[0], path
        if not self.trusted and port not in self.ports:
            raise WebError(f"port {port} is not allowed (only 80 and 443)")
        addresses = [host] if self._is_literal(host) else self.resolve(host, port)
        if not addresses:
            raise WebError(f"{host} did not resolve")
        if not self.trusted:
            for a in addresses:
                if not self.public(a):
                    raise WebError(f"{host} points at {a}, which is not a public internet address")
        path = parts.path or "/"
        if parts.query:
            path += "?" + parts.query
        return parts.scheme, host, port, addresses[0], path

    @staticmethod
    def _is_local_ip(address: str) -> bool:
        import ipaddress

        try:
            return classify_ip(ipaddress.ip_address(address.split("%")[0])) == LOCAL
        except ValueError:
            return False

    @staticmethod
    def _is_literal(host: str) -> bool:
        import ipaddress

        try:
            ipaddress.ip_address(host.split("%")[0])
            return True
        except ValueError:
            return False

    def get(self, url: str, accept: str = "text/html,text/plain,application/json,application/xml;q=0.9,*/*;q=0.1", headers: dict[str, str] | None = None) -> Page:
        """headers (an API key, say) go only to the host the call started at, never to where a redirect leads."""
        deadline = time.monotonic() + TIMEOUT
        first_host = ""
        allow_local = True
        for _hop in range(MAX_REDIRECTS + 1):
            scheme, host, port, address, path = self.check(url, allow_local)
            if self.local is not None and not self.trusted and classify(host) == PUBLIC:
                allow_local = False  # from here on a redirect may not lead to a local address
            first_host = first_host or host
            left = deadline - time.monotonic()
            if left <= 0:
                raise WebError("the request took longer than 10 seconds")
            response, connection = self._request(scheme, host, port, address, path, accept, left, headers if host == first_host else None)
            try:
                if response.status in (301, 302, 303, 307, 308):
                    location = response.getheader("location")
                    if not location:
                        raise WebError(f"redirect with no destination ({response.status})")
                    url = urljoin(url, location)
                    continue
                if response.status >= 400:
                    raise WebError(f"the site answered {response.status} {response.reason}")
                content_type = (response.getheader("content-type") or "text/plain").split(";")[0].strip().lower()
                if content_type not in TEXT_TYPES and not content_type.endswith(("+xml", "+json")):
                    raise WebError(f"that is {content_type}, not text (only web pages, text, JSON and feeds can be read)")
                charset = response.msg.get_content_charset() if response.msg else None
                body = response.read(MAX_BYTES + 1)[:MAX_BYTES]
                return Page(url, content_type, body, charset)
            finally:
                connection.close()
        raise WebError(f"more than {MAX_REDIRECTS} redirects")

    def _request(
        self, scheme: str, host: str, port: int, address: str, path: str, accept: str, timeout: float, extra: dict[str, str] | None = None
    ) -> tuple[http.client.HTTPResponse, http.client.HTTPConnection]:
        pinned = address
        # `localhost` is checked as 127.0.0.1, but a dev server may listen on ::1 only: the other loopback address is tried when the first refuses
        spare = "::1" if pinned == "127.0.0.1" and not self._is_literal(host) else ""

        def open_socket(port_: int, timeout_: float | None) -> socket.socket:
            try:
                return socket.create_connection((pinned, port_), timeout_)
            except ConnectionRefusedError:
                if not spare:
                    raise
                return socket.create_connection((spare, port_), timeout_)

        class Pinned(http.client.HTTPConnection):
            def connect(self) -> None:
                self.sock = open_socket(self.port, self.timeout)

        class PinnedTLS(http.client.HTTPSConnection):
            def connect(self) -> None:
                raw = open_socket(self.port, self.timeout)
                self.sock = tls_context().wrap_socket(raw, server_hostname=host)

        connection: http.client.HTTPConnection = (PinnedTLS if scheme == "https" else Pinned)(host, port, timeout=timeout)
        try:
            connection.request("GET", path, headers={"User-Agent": USER_AGENT, "Accept": accept, "Accept-Encoding": "identity", **(extra or {})})
            return connection.getresponse(), connection
        except (OSError, http.client.HTTPException, ssl.SSLError) as error:
            connection.close()
            raise WebError(f"could not reach {host}: {error}") from error


# the one HTML-to-text is in digest.py (web pages here, email bodies in google.py)


STRICT = Fetcher()


def fetch(url: str, max_chars: int = CHAT_CLIP, fetcher: Fetcher | None = None, local: Callable[[], bool] | None = None) -> str:
    """The page as readable text (with the UNTRUSTED marker), or a plain-words failure. A page longer than max_chars is saved whole:
    the model gets its head, its tail and the output_read id for the rest."""
    max_chars = max(500, min(int(max_chars), 60000))
    try:
        page = (fetcher or (Fetcher(local=local) if local is not None else STRICT)).get(str(url).strip())
    except WebError as error:
        return f"Could not read that page: {error}."
    if page.content_type == "text/html":
        title, text = html_to_text(page.text, page.url)
    else:
        title, text = "", page.text.strip()
    lines = [UNTRUSTED, f"URL: {page.url}"]
    if title:
        lines.append(f"Title: {title}")
    lines += ["", clip_with_ref(text, max_chars) or "(the page has no readable text)"]
    return "\n".join(lines)


# ---------------------------------------------------------------- search


class Result:
    def __init__(self, title: str, url: str, snippet: str) -> None:
        self.title, self.url, self.snippet = title, url, snippet


class Engine:
    name = "engine"

    def search(self, query: str, count: int) -> list[Result]:
        raise NotImplementedError


def real_url(href: str) -> str:
    """DuckDuckGo wraps each result in a redirect (//duckduckgo.com/l/?uddg=<real url>)."""
    absolute = urljoin("https://duckduckgo.com/", href)
    parts = urlparse(absolute)
    if parts.netloc.endswith("duckduckgo.com") and parts.path.startswith("/l/"):
        target = parse_qs(parts.query).get("uddg")
        return target[0] if target else ""
    if parts.netloc.endswith("duckduckgo.com"):
        return ""  # an advertisement or an internal link, not a result
    return absolute


class DuckParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.results: list[Result] = []
        self.field: str | None = None
        self.title = ""
        self.url = ""
        self.snippet = ""

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = dict(attrs)
        classes = (a.get("class") or "").split()
        if tag == "a" and "result__a" in classes:
            self._flush()
            self.url, self.field = real_url(a.get("href") or ""), "title"
        elif tag == "a" and "result__snippet" in classes:
            self.field = "snippet"

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self.field:
            self.field = None

    def handle_data(self, data: str) -> None:
        if self.field == "title":
            self.title += data
        elif self.field == "snippet":
            self.snippet += data

    def _flush(self) -> None:
        if self.title.strip() and self.url.startswith(("http://", "https://")):
            self.results.append(Result(" ".join(self.title.split()), self.url, " ".join(self.snippet.split())))
        self.title = self.url = self.snippet = ""

    def close(self) -> None:
        super().close()
        self._flush()


class DuckDuckGo(Engine):
    name = "DuckDuckGo"

    def __init__(self, fetcher: Fetcher, base: str = "https://html.duckduckgo.com/html/") -> None:
        self.fetcher, self.base = fetcher, base

    def search(self, query: str, count: int) -> list[Result]:
        page = self.fetcher.get(f"{self.base}?q={quote(query)}")
        parser = DuckParser()
        parser.feed(page.text)
        parser.close()
        if not parser.results and ("anomaly-modal" in page.text or "bots use DuckDuckGo" in page.text):
            raise WebError("DuckDuckGo asked for a human check (its bot challenge) instead of giving results; set Margin.searchUrl to a SearXNG address to search reliably")
        return parser.results[:count]


class SearxJson(Engine):
    """A SearXNG-style endpoint: <url>/search?q=...&format=json"""

    name = "your search engine"

    def __init__(self, fetcher: Fetcher, url: str, name: str = "your search engine") -> None:
        self.fetcher, self.url, self.name = fetcher, url.rstrip("/"), name

    def search(self, query: str, count: int) -> list[Result]:
        page = self.fetcher.get(f"{self.url}/search?{urlencode({'q': query, 'format': 'json'})}", accept="application/json")
        try:
            data = json.loads(page.text)
        except ValueError as error:
            raise WebError("the search engine did not answer with JSON (is format=json switched on?)") from error
        found = data.get("results") if isinstance(data, dict) else None
        out: list[Result] = []
        for item in found if isinstance(found, list) else []:
            if isinstance(item, dict) and isinstance(item.get("url"), str):
                title, snippet = item.get("title"), item.get("content")
                out.append(Result(str(title or item["url"]), item["url"], str(snippet or "")))
        return out[:count]


class Brave(Engine):
    """The Brave Search API. The host is fixed: the key is sent to api.search.brave.com and nowhere else."""

    name = "Brave"

    def __init__(self, fetcher: Fetcher, key: str, base: str = BRAVE_URL, host: str = BRAVE_HOST) -> None:
        # base and host are injectable only so a test can aim at a fake server; production never passes them
        self.fetcher, self.key, self.base, self.host = fetcher, key, base, host

    def search(self, query: str, count: int) -> list[Result]:
        if (urlparse(self.base).hostname or "") != self.host:
            raise WebError(f"the Brave key is only ever sent to {self.host}")
        page = self.fetcher.get(
            f"{self.base}?{urlencode({'q': query, 'count': count})}",
            accept="application/json",
            headers={"X-Subscription-Token": self.key},
        )
        try:
            data = json.loads(page.text)
        except ValueError as error:
            raise WebError("Brave did not answer with JSON") from error
        web = data.get("web") if isinstance(data, dict) else None
        found = web.get("results") if isinstance(web, dict) else None
        out: list[Result] = []
        for item in found if isinstance(found, list) else []:
            if isinstance(item, dict) and isinstance(item.get("url"), str):
                out.append(Result(str(item.get("title") or item["url"]), item["url"], str(item.get("description") or "")))
        return out[:count]


def local_up(url: str = LOCAL_SEARCH_URL) -> bool:
    """Does the local SearXNG answer? (its /healthz: cheap, and it does not run a search)"""
    try:
        Fetcher(trusted=True).get(f"{url}/healthz", accept="text/plain")
        return True
    except WebError:
        return False


def pick_engines(own_url: str = "", brave_key: str = "", local: Callable[[], bool] | None = None) -> list[Engine]:
    """Auto: local SearXNG if it answers, else the person's own address, else Brave if a key is saved, else DuckDuckGo."""
    engines: list[Engine] = []
    if (local or local_up)():
        engines.append(SearxJson(Fetcher(trusted=True), LOCAL_SEARCH_URL, "local search"))
    own_url = own_url.strip()
    if own_url.startswith(("http://", "https://")):
        engines.append(SearxJson(Fetcher(trusted=True), own_url, "your search server"))
    if brave_key:
        engines.append(Brave(STRICT, brave_key))
    engines.append(DuckDuckGo(STRICT))
    return engines


SETUP_HINT = "Nothing could search the web. Set one up in Settings > Tools > Search engine: start local search, add your own SearXNG address, or save a Brave API key."


def search(
    query: str,
    count: int = 8,
    engine_url: str = "",
    engine: Engine | None = None,
    brave_key: str = "",
    local: Callable[[], bool] | None = None,
) -> str:
    """Results as text (with the UNTRUSTED marker), or a plain statement that nothing came back."""
    query = str(query).strip()
    if not query:
        return "Search needs some words to look for."
    count = max(1, min(int(count), 20))
    if engine is None:
        engine_url = engine_url.strip()
        if engine_url and not engine_url.startswith(("http://", "https://")):
            return "Search failed: the search engine address in settings must start with http:// or https://."
        engines = pick_engines(engine_url, brave_key, local)
    else:
        engines = [engine]
    failures: list[str] = []
    results: list[Result] = []
    used = engines[0]
    for used in engines:
        try:
            results = used.search(query, count)
        except WebError as error:
            failures.append(f"{used.name}: {error}")
            continue
        if results:
            break
        failures.append(f"{used.name}: no results")
    if not results:
        if engine is not None:
            if failures[0].endswith(": no results"):
                return f"Search returned no results from {used.name} (it may have refused the request, or nothing matched). Try other words."
            return f"Search failed ({used.name}): {failures[0].split(': ', 1)[1]}. Try again later, or read a known page with web_fetch."
        return f"Search failed. {'; '.join(failures)}. {SETUP_HINT} Or read a known page with web_fetch."
    lines = [UNTRUSTED, f"Results for: {query}", ""]
    for i, r in enumerate(results, 1):
        lines.append(f"{i}. {r.title}\n   {r.url}" + (f"\n   {r.snippet}" if r.snippet else ""))
    return "\n".join(lines)
