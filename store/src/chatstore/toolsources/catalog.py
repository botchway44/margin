"""The live tool catalog: every source's tools in one place, found when asked, never copied into a file.

Providers are callables that return the sources they know right now (the built-in ones, the person's outside servers, and
whatever is added later). Adding a provider is the only change a new kind of source needs.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor

from ..connectors.permissions import ConnectorPermissions
from ..notebook_rank import rank
from .base import Catalog, ToolInfo, ToolSource

Provider = Callable[[], list[ToolSource]]
LIST_SECONDS = 10.0
CACHE_SECONDS = 60.0
SUGGEST_LIMIT = 8


def tool_id(source_id: str, name: str) -> str:
    return f"{source_id}/{name}"


class ToolCatalog:
    def __init__(self, providers: list[Provider], clock: Callable[[], float] = time.monotonic, cache_seconds: float = CACHE_SECONDS,
                 permissions: ConnectorPermissions | None = None) -> None:
        self.providers = providers
        self.permissions = permissions  # what the person allowed each tool (connectors/permissions.py): a ceiling, never a grant
        self.clock = clock
        self.cache_seconds = cache_seconds
        self._cache: dict[tuple[str, str], tuple[float, Catalog]] = {}
        self._lock = threading.Lock()

    def sources(self) -> list[ToolSource]:
        out: list[ToolSource] = []
        seen: set[str] = set()
        for provider in self.providers:
            for source in provider():
                if not source.id or source.id in seen:
                    raise ValueError(f"two tool sources use the id '{source.id}': ids must be unique")
                seen.add(source.id)
                out.append(source)
        return out

    def source(self, source_id: str) -> ToolSource | None:
        return next((s for s in self.sources() if s.id == source_id), None)

    def _list(self, source: ToolSource) -> Catalog:
        try:
            return source.catalog(LIST_SECONDS)
        except Exception as error:  # noqa: BLE001  one bad source must never break the catalog
            return Catalog(False, f"{source.label} could not be listed ({type(error).__name__})")

    def fresh(self, source_id: str) -> Catalog:
        """Ask the source now (a run does: the person's approval is checked against what the source says today)."""
        source = self.source(source_id)
        if source is None:
            return Catalog(False, "there is no such source")
        listing = self._list(source)
        with self._lock:
            self._cache[(source.id, source.identity())] = (self.clock(), listing)
        if listing.ok and self.permissions is not None:
            self.permissions.remember(source.id, {t.name: t.read_only for t in listing.tools})  # chats look a tool's class up here
        return listing

    def listing(self, source_id: str) -> Catalog:
        """The source's tools, from the last answer when it is under a minute old."""
        source = self.source(source_id)
        if source is None:
            return Catalog(False, "there is no such source")
        key = (source.id, source.identity())
        with self._lock:
            cached = self._cache.get(key)
        if cached and self.clock() - cached[0] < self.cache_seconds:
            return cached[1]
        return self.fresh(source_id)

    def blocked(self, source_id: str, tool: ToolInfo) -> bool:
        """Is this tool Blocked in Connectors? Without a settings file nothing is."""
        return self.permissions is not None and self.permissions.is_blocked(source_id, tool.name, tool.read_only)

    def count(self, source: ToolSource) -> int | None:
        with self._lock:
            cached = self._cache.get((source.id, source.identity()))
        return len(cached[1].tools) if cached and cached[1].ok else None

    def describe_sources(self) -> list[dict]:
        """The sources, without their tools and without connecting to anything."""
        return [{"id": s.id, "label": s.label, "origin": s.origin, "kind": s.kind, "description": s.description,
                 "hasInstances": s.has_instances, "instances": [a.to_json() for a in s.instances()] if s.has_instances else [],
                 "unattended": s.unattended, "setupNeeded": s.setup_needed(), "toolCount": self.count(s), "hasSecret": s.has_secret, "privateData": s.private_data}
                for s in self.sources()]

    def tools_payload(self, source_id: str) -> dict | None:
        source = self.source(source_id)
        if source is None:
            return None
        listing = self.listing(source_id)
        return {"ok": listing.ok, "reason": listing.reason, "skipped": listing.skipped,
                "tools": [{"id": tool_id(source.id, t.name), "name": t.name, "title": t.title, "description": t.description, "readOnly": t.read_only,
                           "blocked": self.blocked(source.id, t), "chatOnly": t.name in source.chat_only} for t in listing.tools]}

    def suggest(self, text: object, limit: object = SUGGEST_LIMIT) -> dict:
        """The tools whose words best match `text` (BM25 over name, title, description and the source's name), at most `limit`
        in all, grouped by source. No model is involved, so a small local model never sees the whole catalog."""
        cap = limit if isinstance(limit, int) and not isinstance(limit, bool) and 1 <= limit <= 25 else SUGGEST_LIMIT
        sources = [s for s in self.sources() if s.unattended]
        with ThreadPoolExecutor(max_workers=max(1, min(8, len(sources)))) as pool:
            listings = list(pool.map(lambda s: self.listing(s.id), sources))
        pages: dict[int, list[tuple[str, float]]] = {}
        where: dict[int, tuple[ToolSource, object]] = {}
        unreachable = []
        for source, listing in zip(sources, listings):
            if not listing.ok:
                unreachable.append({"sourceId": source.id, "reason": listing.reason})
            for tool in listing.tools:
                if self.blocked(source.id, tool) or tool.name in source.chat_only:  # a Blocked tool is never suggested: it cannot be given to a task (nor can one that works in a chat only)
                    continue
                n = len(pages)
                pages[n] = [(tool.name.replace("_", " "), 3.0), (tool.title, 2.0), (tool.description, 1.0), (source.label, 1.0)]
                where[n] = (source, tool)
        ranked = rank(pages, text if isinstance(text, str) else "")[:cap]
        grouped: dict[str, dict] = {}
        for n, _score in ranked:
            source, tool = where[n]
            group = grouped.setdefault(source.id, {"sourceId": source.id, "sourceLabel": source.label, "tools": []})
            group["tools"].append({"id": tool_id(source.id, tool.name), "name": tool.name, "title": tool.title, "description": tool.description, "readOnly": tool.read_only})
        return {"matches": list(grouped.values()), "unreachable": unreachable}
