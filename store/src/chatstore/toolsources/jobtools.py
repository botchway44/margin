"""A job's tools (job format version 2): built from the live catalog, checked, and what the person signs.

    "tools": {"v": 2, "sources": [{"source", "label", "origin", "identity", "instances": [...],
                                    "grants": [{"name", "readOnly", "basis", "hash"}]}]}

A job has `tools` (this format) or `access` (the older connector list, connectors/), never both. A request only NAMES tools; the
store writes everything else from the catalog, so a request can never supply a tool's words. `basis` is the text that is hashed
(base.py); `hash` must equal the hash of `basis`, which the desktop app checks again by itself before it shows a dialog.

FINGERPRINT v2 = sha256 over length-prefixed parts (4 bytes big-endian each, so no text can run into the next):
    "fp2", name, prompt, schedule,
    for each source (by id):   "source", id, label, origin, identity, instances (sorted, comma-joined)
    for each tool (by source, then name):   "tool", source id, name, readOnly, hash
Everything the approval dialog shows is in it.
"""

from __future__ import annotations

import difflib
import hashlib
import re
import unicodedata

from ..connectors.base import Registry
from .base import READ_LABELS, READ_YES, CanonicalError, ToolSource, tool_hash
from .catalog import ToolCatalog

MAX_TOOLS = 100
SOURCE_ID = re.compile(r"^[A-Za-z0-9_-]{1,70}$")
SOURCE_KEYS = {"source", "label", "origin", "identity", "instances", "grants"}
GRANT_KEYS = {"name", "readOnly", "basis", "hash"}
HEX = re.compile(r"^[0-9a-f]{64}$")


class ToolsError(ValueError):
    """The tools asked for cannot be used. The message is plain words the person can read."""


def is_v2(job: dict) -> bool:
    return isinstance(job.get("tools"), dict)


def migrate_job(job: dict, registry: Registry) -> dict:
    """The job as it is kept: a job with `tools` has no `access` and none of the old connector fields; any other keeps the form it had."""
    if is_v2(job):
        return {k: v for k, v in job.items() if k != "access" and k not in registry.legacy_keys()}
    out = registry.migrate(job)
    out.pop("tools", None)
    return out


# ---- building the record from a request --------------------------------------------------------------

def _ids_of(tools: object, instances: object) -> tuple[list[str], dict[str, list[str]]]:
    """The tool ids a request names, and the accounts it names per source. Accepts a list of ids (or of {"id": ...}, whose other
    fields are ignored) or a record as the app got it (whose words are ignored: they are rebuilt from the catalog)."""
    named: dict[str, list[str]] = {}
    if isinstance(tools, dict) and isinstance(tools.get("sources"), list):
        ids = []
        for source in tools["sources"]:
            if not isinstance(source, dict) or not isinstance(source.get("source"), str) or not isinstance(source.get("grants"), list):
                raise ToolsError("the tools record is not in the expected shape")
            ids += [f"{source['source']}/{g.get('name')}" for g in source["grants"] if isinstance(g, dict)]
            if source.get("instances"):
                named[source["source"]] = [a for a in source["instances"] if isinstance(a, str)]
        tools = ids
    if not isinstance(tools, list):
        raise ToolsError("tools must be a list of tools, each as 'source/tool'")
    ids = []
    for item in tools:
        value = item.get("id") if isinstance(item, dict) else item
        if not isinstance(value, str):
            raise ToolsError("each tool must be written as 'source/tool'")
        if value not in ids:
            ids.append(value)
    if instances is not None:
        if not isinstance(instances, dict) or not all(isinstance(k, str) and isinstance(v, list) for k, v in instances.items()):
            raise ToolsError("instances must say, for each source, a list of accounts")
        named = {k: list(v) for k, v in instances.items()}
    return ids, named


def build_record(catalog: ToolCatalog, tools: object, instances: object = None) -> dict:
    ids, named = _ids_of(tools, instances)
    if len(ids) > MAX_TOOLS:
        raise ToolsError(f"a task may use at most {MAX_TOOLS} tools")
    by_id = {s.id: s for s in catalog.sources()}
    wanted: dict[str, list[str]] = {}
    for tool_id in ids:
        source_id, _, name = tool_id.partition("/")
        if not source_id or not name:
            raise ToolsError(f"'{tool_id}' needs a source and a tool, written as 'source/tool'")
        if source_id not in by_id:
            raise ToolsError(f"There is no tool source '{source_id}'. Known: {', '.join(by_id)}")
        wanted.setdefault(source_id, []).append(name)
    for key in named:
        if key not in wanted:
            raise ToolsError(f"Accounts were given for '{key}', but no tool of it is in this task")
    sources = []
    for source_id in sorted(wanted):
        source = by_id[source_id]
        if not source.unattended:
            raise ToolsError(f"{source.label} works in chat only: a scheduled task cannot use it.")
        listing = catalog.fresh(source_id)
        if not listing.ok:
            raise ToolsError(f"{source.label} cannot be used right now: {listing.reason}")
        live = {t.name: t for t in listing.tools}
        grants = []
        for name in sorted(set(wanted[source_id])):
            found = live.get(name)
            if found is None:
                close = difflib.get_close_matches(name, list(live), n=3, cutoff=0.4) or list(live)[:3]
                raise ToolsError(f"There is no tool '{source_id}/{name}'. Closest: {', '.join(f'{source_id}/{c}' for c in close) or 'none, this source lists no tools'}. Choose from the tool list.")
            if name in source.chat_only:
                raise ToolsError(f"'{name}' from {source.label} works in a chat only, because the person has to approve each change there. A scheduled task cannot use it.")
            if catalog.blocked(source_id, found):
                raise ToolsError(f"'{name}' from {source.label} is blocked in Connectors, so a task cannot use it. Unblock it there first.")
            grants.append({"name": name, "readOnly": found.read_only, "basis": found.basis, "hash": found.hash})
        sources.append({"source": source_id, "label": source.label, "origin": source.origin, "identity": source.identity(),
                        "instances": _instances(source, named.get(source_id)), "grants": grants})
    held = {s["source"] for s in sources}
    for s in sources:
        for other in by_id[s["source"]].excludes:
            if other in held:
                raise ToolsError(f"{by_id[s['source']].label} cannot be used together with {by_id[other].label} in one task.")
    return {"v": 2, "sources": sources}


def _instances(source: ToolSource, raw: list | None) -> list[str]:
    if not source.has_instances:
        if raw:
            raise ToolsError(f"{source.label} does not use accounts")
        return []
    try:
        names = sorted({source.normalize_instance(a) for a in (raw or [])})
    except ValueError as error:
        raise ToolsError(str(error)) from error
    if not names:
        raise ToolsError(f"{source.label} needs at least one account")
    if len(names) > source.max_instances:
        raise ToolsError(f"a task may use at most {source.max_instances} accounts of {source.label}")
    return names


# ---- checking a record that is already in a job -----------------------------------------------------

def _plain(text: str) -> bool:
    return all(unicodedata.category(c) not in ("Cc", "Cf", "Zl", "Zp") for c in text)


def record_ok(job: dict) -> bool:
    """Is the job's `tools` a well-formed, untampered record: exactly the known fields, in order, each hash the hash of its text,
    nothing but Margin's own code labelled "only reads"? A job whose record fails this never runs and cannot be approved."""
    record = job.get("tools")
    if not isinstance(record, dict) or set(record) != {"v", "sources"} or record["v"] != 2 or not isinstance(record["sources"], list) or "access" in job:
        return False
    ids = [s.get("source") if isinstance(s, dict) else None for s in record["sources"]]
    if ids != sorted(i for i in ids if isinstance(i, str)) or len(set(ids)) != len(ids):
        return False
    for source in record["sources"]:
        if not isinstance(source, dict) or set(source) != SOURCE_KEYS or not SOURCE_ID.match(str(source["source"])):
            return False
        if not all(isinstance(source[k], str) and _plain(source[k]) for k in ("label", "origin", "identity")) or "|" not in source["identity"]:
            return False
        instances = source["instances"]
        if not (isinstance(instances, list) and all(isinstance(a, str) for a in instances) and instances == sorted(set(instances))):
            return False
        grants = source["grants"]
        if not isinstance(grants, list) or not grants:
            return False
        names = [g.get("name") if isinstance(g, dict) else None for g in grants]
        if names != sorted(n for n in names if isinstance(n, str)) or len(set(names)) != len(names):
            return False
        for grant in grants:
            if set(grant) != GRANT_KEYS or not isinstance(grant["name"], str) or grant["readOnly"] not in READ_LABELS:
                return False
            if grant["readOnly"] == READ_YES and not source["identity"].startswith("builtin|"):
                return False  # an outside tool is never "only reads": that is Margin's own word for its own code
            basis = grant["basis"]
            try:
                if not isinstance(basis, dict) or basis.get("name") != grant["name"] or not HEX.match(str(grant["hash"])) or tool_hash(basis) != grant["hash"]:
                    return False
            except CanonicalError:
                return False
    return True


# ---- the fingerprint --------------------------------------------------------------------------------

def _key(text: str) -> bytes:
    return text.encode("utf-8", "surrogatepass")


def fingerprint_v2(job: dict) -> str:
    """See the module note. A record that is not well-formed gets a fingerprint nobody can sign for (and record_ok says no)."""
    if not record_ok(job):
        return hashlib.sha256(b"fp2-invalid-tools-record").hexdigest()
    parts = [b"fp2"] + [str(job.get(key, "")).encode() for key in ("name", "prompt", "schedule")]
    sources = sorted(job["tools"]["sources"], key=lambda s: _key(s["source"]))
    for s in sources:
        parts += [b"source", *(_key(s[k]) for k in ("source", "label", "origin", "identity")), _key(",".join(sorted(s["instances"], key=_key)))]
    for s in sources:
        for g in sorted(s["grants"], key=lambda g: _key(g["name"])):
            parts += [b"tool", _key(s["source"]), _key(g["name"]), g["readOnly"].encode(), g["hash"].encode()]
    return hashlib.sha256(b"".join(len(p).to_bytes(4, "big") + p for p in parts)).hexdigest()
