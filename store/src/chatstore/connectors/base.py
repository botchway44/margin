"""What a connector is, and the registry that holds them.

A CONNECTOR is one thing a scheduled task may be given access to: the public web, the sandbox machine, the person's
signed-in browser, an account of the person's, a notes file... Everything generic (checking a job, signing it for approval, building a
run's tools and prompt, the Access tab in the app) goes through the registry and knows no connector by name.

Adding a connector = write one `Connector` subclass and add it to `default_registry` (connectors/__init__.py). Nothing in
schedule.py, agent_run.py, server.py or the app changes.

A job holds `access`: a list of grants, `{"connector": "<id>"}` or `{"connector": "<id>", "accounts": ["..."]}`.
"""

from __future__ import annotations

import hashlib
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path


class ConnectorError(ValueError):
    """A grant or a tool call is not acceptable. `handover` is an optional note for the person's list (hand_over shape)."""

    def __init__(self, message: str, handover: dict | None = None) -> None:
        super().__init__(message)
        self.handover = handover


@dataclass(frozen=True)
class Account:
    id: str
    label: str
    description: str = ""
    ok: bool = True  # False: it is listed but cannot be used until the person fixes it (the note says how)
    note: str = ""

    def to_json(self) -> dict:
        return {"id": self.id, "label": self.label, "description": self.description, "ok": self.ok, "note": self.note}


ToolReply = tuple[str, bool]  # (text for the model, ok)


class Connector:
    id = ""
    label = ""
    description = ""  # one plain line, shown next to the toggle
    read_only = True  # False when it can change something outside the run
    # True: what its tools bring back (and what the model sent them) comes from a linked account or an outside service, so the
    # notebook, saved episodes and exported traces never keep it (privacy.py). Only a connector whose tools touch nothing
    # of the person's (the public web, the sandbox, its own notes) says False. Not declaring it fails safe: private.
    private_data = True
    has_accounts = False  # True: a grant names which accounts (checkboxes); False: it is on or off
    default = False  # True: a job made without an `access` list has it (older jobs read the same way)
    excludes: tuple[str, ...] = ()  # ids of connectors that are NOT available while this one is granted
    fallback_to = ""  # id of the connector that does the run when this one is not available() at its start (and both are granted); the run says so
    fallback_reason = ""
    fallback_prompt = ""
    legacy_keys: tuple[str, ...] = ()  # job fields older versions used for this connector (read once, then dropped)
    tag: str | None = None  # the name in the approval signature; defaults to the id. NEVER change it once shipped.
    max_accounts = 5
    contract = "1"  # raise it when one of this connector's tools gains power or changes its inputs: jobs that hold the tool then need a new yes
    permission_own: tuple[str, ...] = ()  # tools with a permission level of their own: Needs approval until chosen, Blocked when their group is, never moved by the group's Always allow (connectors/permissions.py)
    permission_everything: bool = False  # offers the one "Always allow everything" switch (connectors/permissions.py `everything`): the signed-in browser and the whiteboard
    permission_allow: tuple[str, ...] = ()  # tools that change things but start at Always allow (their group's setting, or their own, still beats it)
    permission_reads: tuple[str, ...] = ()  # tools that count as `reads` in Connectors permissions only (labels and signatures are untouched)
    # A connector can be read-only overall and still have ONE tool that changes something outside Margin. Each of these is generic: a tool named here ...
    change_tools: tuple[str, ...] = ()  # ... is labelled "changes" (not "only reads") in the catalog, in a job's blocked list and in the chat gate, so it never defaults to Always allow
    chat_only: tuple[str, ...] = ()  # ... is never offered to, nor run for, a scheduled job (jobs cannot ask the person, so they cannot change this)
    permission_no_allow: tuple[str, ...] = ()  # ... may be Blocked or Needs approval, never Always allow (the store refuses it, and reads a stored "allow" as "ask")
    approves_in_result: tuple[str, ...] = ()  # ... only PREPARES a change that the person approves in the desktop window that the card under the result opens, so the chat does not ask a second time
    strict_default = False  # True: with no saved setting every tool asks, reads included (a connector that acts as the person)
    keywords: tuple[str, ...] = ()  # words in a task that suggest it needs this connector (the chat checks them)
    hint = ""  # shown when it is not set up: how to set it up

    def chat_only_refusal(self, name: str) -> str:
        """What a job is told when it calls one of this connector's chat-only tools."""
        return f"'{name}' works in a chat only: it needs the person's approval there. A scheduled job cannot use it. Use hand_over to ask the person."

    def read_label(self, name: str) -> str:
        """The catalog's read label for one of this connector's tools: "yes" only when the connector and the tool both only read."""
        return "yes" if self.read_only and name not in self.change_tools else "no"

    # ---- what the job holds -------------------------------------------------------------------
    def normalize_account(self, raw: object) -> str:
        if not isinstance(raw, str) or not raw.strip():
            raise ConnectorError(f"{self.label}: an account must be a non-empty text")
        return raw.strip().lower()

    def legacy(self, fields: dict) -> tuple[bool, dict | None]:
        """Read this connector's old-style fields: (were they given, the grant they mean or None for 'off')."""
        return False, None

    # ---- what the person sees -----------------------------------------------------------------
    def setup_needed(self) -> str | None:
        """None when it is ready to use, else one plain sentence saying what to do first."""
        return None

    def accounts(self) -> list[Account]:
        return []

    # ---- a run --------------------------------------------------------------------------------
    def available(self) -> bool:
        """Whether it is there right now (a connector that can go away while the store runs, like the person's own browser, says so here)."""
        return self.usable()

    def usable(self) -> bool:
        """Whether this store can run it at all right now (a service it needs is missing: no tools are offered)."""
        return True

    def tools(self) -> list[dict]:
        return []

    def prompt(self, grant: dict, job: dict) -> str:
        """The paragraph added to the run's instructions while this is granted ('' for none)."""
        return ""

    def run_tool(self, name: str, args: dict, grant: dict, state: dict) -> ToolReply:
        raise ConnectorError(f"unknown tool {name}")

    def finish(self, state: dict) -> None:
        """Called once when a run ends, however it ended (close what this connector opened)."""

    def forget(self, job_id: str, home: Path) -> None:
        """Called when a job is deleted (remove anything this connector kept for it)."""

    # ---- derived ------------------------------------------------------------------------------
    @property
    def signature_tag(self) -> str:
        return self.tag or self.id

    def tool_names(self) -> set[str]:
        return {t["function"]["name"] for t in self.tools()}

    def describe(self, registry: Registry) -> dict:
        return {"id": self.id, "label": self.label, "description": self.description, "readOnly": self.read_only,
                "hasAccounts": self.has_accounts, "default": self.default, "maxAccounts": self.max_accounts if self.has_accounts else 0,
                "setupNeeded": self.setup_needed(), "hint": self.hint, "keywords": list(self.keywords),
                "accounts": [a.to_json() for a in self.accounts()] if self.has_accounts else [],
                "excludes": [{"id": c.id, "label": c.label} for c in registry.all() if c.id in self.excludes],
                "tools": sorted(self.tool_names()),
                "tag": self.signature_tag,
                "noAllow": list(self.permission_no_allow), "chatOnly": list(self.chat_only), "approvesInResult": list(self.approves_in_result)}


def tool_definition(name: str, description: str, properties: dict[str, dict], required: list[str]) -> dict:
    return {"type": "function", "function": {"name": name, "description": description,
                                             "parameters": {"type": "object", "properties": properties, "required": required}}}


class Registry:
    """The connectors, in a fixed order (the order is part of the approval signature, so it never changes for shipped ones)."""

    def __init__(self, connectors: Iterable[Connector]) -> None:
        self._list = list(connectors)
        ids = [c.id for c in self._list]
        if len(set(ids)) != len(ids) or "" in ids:
            raise ValueError("connector ids must be unique and not empty")
        tags = [c.signature_tag for c in self._list]
        if len(set(tags)) != len(tags):
            raise ValueError("connector signature tags must be unique")
        for c in self._list:  # a tool that is approved in its result must be one that can never be Always allow, and has a level of its own
            for name in c.approves_in_result:
                if name not in c.permission_no_allow or name not in c.permission_own or name not in c.change_tools:
                    raise ValueError(f"{c.id}: '{name}' is approved in its result, so it must also be a change tool with its own level and no Always allow")
        self._by_id = {c.id: c for c in self._list}

    def all(self) -> list[Connector]:
        return list(self._list)

    def get(self, connector_id: str) -> Connector | None:
        return self._by_id.get(connector_id)

    def describe(self) -> list[dict]:
        return [c.describe(self) for c in self._list]

    def public_tool_names(self) -> set[str]:
        """The tools of connectors that declared `private_data = False`. A name that a private connector also uses stays private."""
        private = {name for c in self._list if c.private_data for name in c.tool_names()}
        return {name for c in self._list if not c.private_data for name in c.tool_names()} - private

    # ---- grants -------------------------------------------------------------------------------

    def defaults(self) -> list[dict]:
        return [{"connector": c.id} for c in self._list if c.default]

    def clean(self, raw: object) -> list[dict]:
        """Check a list of grants from a request and return them in the one canonical form (registry order, accounts sorted).
        Raises ConnectorError with a message the person can read."""
        if not isinstance(raw, list):
            raise ConnectorError("access must be a list of {connector, accounts?}")
        found: dict[str, dict] = {}
        for item in raw:
            if not isinstance(item, dict) or not isinstance(item.get("connector"), str):
                raise ConnectorError("each access entry needs a connector id")
            connector = self._by_id.get(item["connector"])
            if connector is None:
                raise ConnectorError(f"unknown connector: {item['connector']}. Known: {', '.join(self._by_id)}")
            if connector.has_accounts:
                accounts = item.get("accounts")
                if accounts is None:
                    accounts = []
                if not isinstance(accounts, list):
                    raise ConnectorError(f"{connector.label}: accounts must be a list")
                names = sorted({connector.normalize_account(a) for a in accounts} | set(found.get(connector.id, {}).get("accounts", [])))
                if len(names) > connector.max_accounts:
                    raise ConnectorError(f"a job may use at most {connector.max_accounts} {connector.label} accounts")
                if names:  # a grant of a connector with accounts and no account is no grant
                    found[connector.id] = {"connector": connector.id, "accounts": names}
            else:
                found[connector.id] = {"connector": connector.id}
        return [found[c.id] for c in self._list if c.id in found]

    def grants_of(self, job: dict) -> list[dict]:
        """The job's grants in canonical form. A job with no `access` list is an older job: it has the defaults, plus
        whatever its old fields say. Old fields that are still present (a file edited by hand) win over `access`."""
        raw = job.get("access")
        try:
            grants = self.clean(raw if isinstance(raw, list) else self.defaults())
        except ConnectorError:
            grants = []  # a hand-edited, unreadable list gives the job nothing
        return self.overlay(grants, job)

    def overlay(self, grants: list[dict], fields: dict, strict: bool = False) -> list[dict]:
        """Apply old-style fields (the fields older versions used) over grants. strict=True (a request) raises on a bad value; a stored job's bad value is skipped."""
        by_id = {g["connector"]: g for g in grants}
        for connector in self._list:
            try:
                given, grant = connector.legacy(fields)
            except ConnectorError:
                if strict:
                    raise
                continue
            if given:
                if grant is None:
                    by_id.pop(connector.id, None)
                else:
                    by_id[connector.id] = grant
        try:
            return self.clean(list(by_id.values()))
        except ConnectorError:
            if strict:
                raise
            return [g for g in grants if g["connector"] in self._by_id]

    def legacy_keys(self) -> set[str]:
        return {key for c in self._list for key in c.legacy_keys}

    def migrate(self, job: dict) -> dict:
        """The job as it is kept: `access` set, the old fields gone."""
        out = {k: v for k, v in job.items() if k not in self.legacy_keys()}
        out["access"] = self.grants_of(job)
        return out

    def excluded(self, grants: list[dict]) -> set[str]:
        ids = {g["connector"] for g in grants}
        return {other for c in self._list if c.id in ids for other in c.excludes}

    def effective(self, grants: list[dict]) -> list[tuple[Connector, dict]]:
        """The grants that really apply in a run: usable here and not excluded by another grant."""
        gone = self.excluded(grants)
        return [(self._by_id[g["connector"]], g) for g in grants if g["connector"] not in gone and self._by_id[g["connector"]].usable()]

    # ---- the approval signature ---------------------------------------------------------------

    def signature_parts(self, job: dict) -> list[bytes]:
        """What the grants add to the fingerprint, in registry order. A job with nothing special adds nothing, so a job that
        has only what older jobs had (the defaults, plus the signed-in browser and account connectors) keeps its old fingerprint.
          * a connector that is not a default adds `tag:1` (or `tag:a,b` with accounts) when granted;
          * a default connector adds `without:tag` when it is missing, unless a granted connector excludes it anyway."""
        grants = self.grants_of(job)
        held = {g["connector"]: g for g in grants}
        gone = self.excluded(grants)
        parts: list[bytes] = []
        for c in self._list:
            grant = held.get(c.id)
            if c.default:
                if grant is None and c.id not in gone:
                    parts.append(f"without:{c.signature_tag}".encode())
            elif grant is not None:
                parts.append((f"{c.signature_tag}:" + (",".join(grant["accounts"]) if c.has_accounts else "1")).encode())
        return parts

    def fingerprint(self, job: dict) -> str:
        """What the person approves: name, prompt, schedule and the grants. Each part is length-prefixed (4 bytes, big-endian)
        so no text can run into the next; all 256 bits are kept. The desktop app computes the same thing from what it shows
        (desktop/schedule/controller.js), with the registry's `default`, `excludes`, `tag` and order from /api/connectors."""
        parts = [str(job.get(key, "")).encode() for key in ("name", "prompt", "schedule")] + self.signature_parts(job)
        return hashlib.sha256(b"".join(len(p).to_bytes(4, "big") + p for p in parts)).hexdigest()
