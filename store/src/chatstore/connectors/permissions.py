"""What the assistant may do with each connector's tools: Blocked, Needs approval or Always allow (docs/plans/connectors.md, section 5).

The settings live in one small file the store owns (`connector-permissions.json` in the data folder, mode 0600), written whole to a
temporary file and swapped in, so a crash leaves the old file or the new one and never half of each.

    {"v": 1, "connectors": {"<source id>": {"defaults": "added" | "strict",
                                             "groups": {"reads": "allow", "changes": "ask"},
                                             "tools": {"<tool name>": "blocked"},
                                             "known": {"<tool name>": "reads" | "changes"}}}}

`known` is the class each tool had the last time Margin listed the connector's tools (`remember`). A chat uses it, because the page that runs
the chat may not hold the server's hints; a tool that is not in it counts as `changes`. Apart from `known`, only what the person CHANGED is stored. A tool's setting is, in this order: its own entry, its group's entry, the default. The default
comes from the tool's class (`reads`: it only looks; `changes`: anything else, and anything we do not know) and from `defaults`:
`added` (a server the person added by hand: reads are Always allow) or `strict` (a catalog or imported server: everything asks).

A setting is a CEILING, never a grant. It only ever removes a tool or asks first; it can never give a scheduled task a tool that the
task's own signed approval does not hold, and it is not part of any fingerprint.

A file that cannot be read is copied aside and every tool is treated as Blocked until the person chooses to start again (`reset`): a damaged
file must never quietly allow what was blocked, and no change is written over it (it would drop every other connector's settings). The damaged file stays where it is, so a restart is just as strict.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
from collections.abc import Callable, Collection
from dataclasses import dataclass, field, replace
from pathlib import Path

BLOCKED, ASK, ALLOW = "blocked", "ask", "allow"
SETTINGS = (BLOCKED, ASK, ALLOW)
READS, CHANGES = "reads", "changes"
GROUPS = (READS, CHANGES)
ADDED, STRICT = "added", "strict"
VERSION = 1
MAX_BODY = 64 * 1024  # a request bigger than this is refused (its bytes are discarded, never parsed; server._refuse_unread)
MAX_TOOLS_PER_CONNECTOR = 500
MAX_CONNECTORS = 200
TOOL_NAME = re.compile(r"^[A-Za-z0-9_.-]{1,128}$")
SOURCE_ID = re.compile(r"^[A-Za-z0-9_-]{1,70}$")
READ_LABELS = ("yes", "claimed")  # toolsources/base.py: Margin's own reading code, or a server that says it only reads


NO_ALLOW_REFUSAL = "Changing a spreadsheet always asks you in this version."
DAMAGED_REFUSAL = "The permissions file could not be read, so nothing was changed (a change would have erased every other connector's settings). Choose Start again to clear it, then set each connector up again."


class PermissionsError(ValueError):
    """A request the person (or the page) made that cannot be saved. The message is plain words."""


def group_of(read_label: str) -> str:
    """`reads` only for a tool that is Margin's own reader or that its server SAYS only reads. Anything else, or anything odd, is `changes`."""
    return READS if read_label in READ_LABELS else CHANGES


def default_setting(group: str, defaults: str) -> str:
    return ALLOW if group == READS and defaults == ADDED else ASK


@dataclass(frozen=True)
class Entry:
    defaults: str = ADDED
    groups: dict[str, str] = field(default_factory=dict)
    tools: dict[str, str] = field(default_factory=dict)
    known: dict[str, str] = field(default_factory=dict)
    levels: dict[str, str] = field(default_factory=dict)  # the level of each tool that has one of its own (`own`): kept apart from `tools`, so an older file's entry for the same tool never counts
    default_allow: frozenset[str] = field(default=frozenset(), compare=False)  # tools that start at Always allow although they change things (never stored: the connector declares them, see `declare`)
    own: frozenset[str] = field(default=frozenset(), compare=False)  # tools with their OWN level (never stored: the connector declares them, see `declare`)
    no_allow: frozenset[str] = field(default=frozenset(), compare=False)  # tools whose level can be Blocked or Needs approval only (never stored: declared too)
    everything: bool = False  # the one switch "Always allow everything" (only a connector that declares it, the signed-in browser): every level that is not Blocked runs without asking
    can_everything: bool = field(default=False, compare=False)  # the connector declared the switch (never stored)

    def to_json(self) -> dict:
        out = {"defaults": self.defaults, "groups": dict(self.groups), "tools": dict(self.tools), "known": dict(self.known)}
        if self.everything:
            out["everything"] = True  # written only while it is on: a file that never had it stays as it was
        if self.levels:
            out["levels"] = dict(self.levels)  # written only once the person chose one: a file that never had one stays as it was
        return out


def _entry_from(raw: object) -> Entry | None:
    """One stored entry, or None if it is not exactly the expected shape (the whole file is then treated as damaged)."""
    if not isinstance(raw, dict) or set(raw) - {"defaults", "groups", "tools", "known", "levels", "everything"}:
        return None
    defaults, groups, tools, known, levels = raw.get("defaults", ADDED), raw.get("groups", {}), raw.get("tools", {}), raw.get("known", {}), raw.get("levels", {})
    if not isinstance(raw.get("everything", False), bool):
        return None
    if defaults not in (ADDED, STRICT) or not isinstance(groups, dict) or not isinstance(tools, dict) or not isinstance(known, dict) or not isinstance(levels, dict):
        return None
    if len(tools) > MAX_TOOLS_PER_CONNECTOR or len(known) > MAX_TOOLS_PER_CONNECTOR:
        return None
    if not all(isinstance(n, str) and TOOL_NAME.match(n) and g in GROUPS for n, g in known.items()):
        return None
    if not all(g in GROUPS and s in SETTINGS for g, s in groups.items()):
        return None
    if not all(isinstance(n, str) and TOOL_NAME.match(n) and s in SETTINGS for n, s in {**tools, **levels}.items()) or len(levels) > MAX_TOOLS_PER_CONNECTOR:
        return None
    return Entry(defaults, dict(groups), dict(tools), dict(known), dict(levels), everything=raw.get("everything", False))


def parse(text: str) -> dict[str, Entry] | None:
    """The file's connectors, or None if it is not a valid settings file."""
    try:
        data = json.loads(text)
    except ValueError:
        return None
    if not isinstance(data, dict) or data.get("v") != VERSION or set(data) - {"v", "connectors"} or not isinstance(data.get("connectors"), dict):
        return None
    if len(data["connectors"]) > MAX_CONNECTORS:
        return None
    out: dict[str, Entry] = {}
    for source_id, raw in data["connectors"].items():
        entry = _entry_from(raw)
        if not isinstance(source_id, str) or not SOURCE_ID.match(source_id) or entry is None:
            return None
        out[source_id] = entry
    return out


class ConnectorPermissions:
    def __init__(self, path: Path, clock: Callable[[], float] = time.time) -> None:
        self.path = path
        self.clock = clock
        self._lock = threading.Lock()
        self._damaged = False
        self._copy_kept = False  # a copy of the damaged file exists beside it (so the message may say so)
        self._strict: set[str] = set()  # sources whose default is "everything asks", even with no entry yet (a connector declares it)
        self._no_allow: dict[str, frozenset[str]] = {}  # tools that may never be Always allow (a change that is approved in the desktop approval window each time)
        self._own: dict[str, frozenset[str]] = {}  # tools a connector gives a level of their own (the signed-in browser's "run code"): Needs approval unless chosen, and Blocked when the group is
        self._allowed: dict[str, frozenset[str]] = {}  # tools of a source that start at Always allow in their group (the board's board_edit); a saved group or tool setting still beats it
        self._everything: set[str] = set()  # sources that offer the one "Always allow everything" switch
        self._reads: dict[str, frozenset[str]] = {}  # tools a connector declares as `reads` for PERMISSIONS ONLY (its tool labels, and so every signature, are untouched)

    def declare(self, source_id: str, reads: Collection[str] = (), strict: bool = False, own: Collection[str] = (), no_allow: Collection[str] = (), everything: bool = False, allow: Collection[str] = ()) -> None:
        """What a connector says about itself, set once when the store starts: which of its tools count as `reads` here, whether it starts strict,
        and which tools have a level of their own (`effective`): they ask until the person chooses, and are Blocked when their group is."""
        if reads:
            self._reads[source_id] = frozenset(reads)
        if own:
            self._own[source_id] = frozenset(own)
        if no_allow:
            self._no_allow[source_id] = frozenset(no_allow)
        if allow:
            self._allowed[source_id] = frozenset(allow)
        if strict:
            self._strict.add(source_id)
        if everything:
            self._everything.add(source_id)

    def label(self, source_id: str, tool: str, read_label: str) -> str:
        """The read label the permission model uses for a tool: a declared read counts as one, anything else keeps its own label."""
        return "yes" if tool in self._reads.get(source_id, frozenset()) else read_label

    def _entry(self, entries: dict[str, Entry], source_id: str) -> Entry:
        """The entry in force for a source, with the tools that have a level of their own marked on it (that mark is never written)."""
        entry = self._stored_entry(entries, source_id)
        own = self._own.get(source_id, frozenset())
        no_allow = self._no_allow.get(source_id, frozenset())
        can = source_id in self._everything
        allowed = self._allowed.get(source_id, frozenset())
        return replace(entry, own=own, no_allow=no_allow, default_allow=allowed, can_everything=can, everything=entry.everything and can) if own or no_allow or allowed or can or entry.everything else entry

    def _stored_entry(self, entries: dict[str, Entry], source_id: str) -> Entry:
        """The entry in force for a source. A strict source ALWAYS uses the strict default, whatever an older file stored (main wrote
        `defaults: "added"` for every source it listed, and under "added" reads default to Allow). A file from before reading was its own
        level (a declared read still classed `changes`, or no class at all) held ONE setting for every tool, `groups.changes`: reading
        inherits it, so Blocked stays Blocked and Needs approval stays Needs approval, and nothing becomes more permissive by upgrading."""
        found = entries.get(source_id)
        if source_id not in self._strict:
            return found if found is not None else Entry(ADDED)
        if found is None:
            return Entry(STRICT)
        reads = self._reads.get(source_id, frozenset())
        older = bool(reads) and not any(found.known.get(t) == READS for t in reads)
        groups = dict(found.groups)
        if older and READS not in groups and CHANGES in groups:
            groups[READS] = groups[CHANGES]
        known = {**found.known, **{t: READS for t in reads if t in found.known}} if older else found.known
        return Entry(STRICT, groups, dict(found.tools), known, dict(found.levels), everything=found.everything)

    # ---- reading and writing the file ---------------------------------------------------------

    def _read(self) -> dict[str, Entry]:
        """Caller holds the lock."""
        try:
            text = self.path.read_text()
        except FileNotFoundError:
            self._damaged = False
            return {}
        except OSError:
            self._damaged = True
            self._copy_kept = False  # it cannot even be read: there is nothing to copy
            return {}
        found = parse(text)
        if found is None:
            self._damaged = True
            self._copy_kept = self._keep_copy(text)
            return {}
        self._damaged = False
        return found

    def _keep_copy(self, text: str) -> bool:
        """Keep ONE copy of this damaged content beside the file for the person or a developer (the damaged file itself STAYS, so every later read and
        restart still fails closed until the person starts again). A copy that is already there is not made again. True when a copy exists now."""
        try:
            for older in self.path.parent.glob("connector-permissions.damaged-*.json"):
                if older.read_text() == text:
                    return True
            aside = self.path.with_name(f"connector-permissions.damaged-{int(self.clock())}.json")
            if aside.exists():
                return False  # the same second, other content: not overwritten
            aside.write_text(text)
            return True
        except OSError:
            return False

    @property
    def copy_kept(self) -> bool:
        with self._lock:
            self._read()
            return self._copy_kept

    def damaged_note(self) -> str:
        """What to tell the person about a damaged file, true to what happened."""
        return "The permissions file could not be read, so every tool is blocked." + (" A copy of it was kept." if self.copy_kept else " A copy of it could not be kept.") + " Choose Start again to clear it, then set each connector up again."

    def _write(self, entries: dict[str, Entry]) -> None:
        text = json.dumps({"v": VERSION, "connectors": {k: e.to_json() for k, e in sorted(entries.items())}}, indent=1, sort_keys=True)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, self.path)
        self._damaged = False

    # ---- reading ------------------------------------------------------------------------------

    @property
    def damaged(self) -> bool:
        with self._lock:
            self._read()
            return self._damaged

    def get(self, source_id: str) -> Entry:
        with self._lock:
            return self._entry(self._read(), source_id)

    def all(self) -> tuple[dict[str, Entry], bool]:
        """Every stored connector, and whether the file was damaged (then every tool is Blocked)."""
        with self._lock:
            entries = self._read()
            damaged = self._damaged
            return ({**entries, **{sid: self._entry(entries, sid) for sid in self._strict}} if not damaged else entries), damaged

    def setting(self, source_id: str, tool: str, read_label: str) -> str:
        """The setting in force for one tool. Never raises; a damaged file answers Blocked for everything."""
        with self._lock:
            entries = self._read()
            if self._damaged:
                return BLOCKED
            entry = self._entry(entries, source_id)
        return effective(entry, tool, self.label(source_id, tool, read_label))

    def is_blocked(self, source_id: str, tool: str, read_label: str) -> bool:
        return self.setting(source_id, tool, read_label) == BLOCKED

    # ---- changing -----------------------------------------------------------------------------

    def update(self, source_id: str, known: dict[str, str], groups: object = None, tools: object = None, everything: object = None) -> Entry:
        """Save a change. `known` maps each tool the connector offers now to its read label. Names and settings are checked first and
        nothing is written unless every part is valid. A group setting applies to every tool of the group: it replaces their own entries."""
        if not SOURCE_ID.match(source_id):
            raise PermissionsError("That connector has no settings.")
        known = {n: self.label(source_id, n, lab) for n, lab in known.items()}
        new_groups = _check_groups(groups)
        new_tools = _check_tools(tools)
        if everything is not None and not isinstance(everything, bool):
            raise PermissionsError("everything is true or false")
        if not new_groups and not new_tools and everything is None:
            raise PermissionsError("Say which group or tools to change, and to what.")
        with self._lock:
            entries = self._read()
            if self._damaged:  # never write a file that holds only this change: every other connector's settings would be lost without a word
                raise PermissionsError(DAMAGED_REFUSAL)
            entry = self._entry(entries, source_id)
            if everything is not None and source_id not in self._everything:
                raise PermissionsError("This connector has no such switch.")
            refused = next((n for n, s in new_tools.items() if s == ALLOW and n in entry.no_allow), None)
            if refused is not None:
                raise PermissionsError(NO_ALLOW_REFUSAL)
            for group, setting in new_groups.items():  # a group of changes that each need approval cannot be set to Always allow either (it would only READ so)
                members = [n for n in known if group_of(known[n]) == group]
                if setting == ALLOW and members and all(n in entry.no_allow for n in members):
                    raise PermissionsError(NO_ALLOW_REFUSAL)
            unknown = [n for n in new_tools if n not in known and n not in entry.tools]
            if unknown:
                raise PermissionsError(f"This connector has no tool called '{unknown[0][:60]}'.")
            if new_groups and not known:
                raise PermissionsError("This connector's tools could not be listed just now, so a whole group cannot be changed. Try again in a moment.")
            merged_groups = {**entry.groups, **new_groups}
            own_new = {n: s for n, s in new_tools.items() if n in entry.own}  # a tool with its own level is saved as that level, never as a per-tool entry
            merged_tools = {n: s for n, s in entry.tools.items() if not (n in known and group_of(known[n]) in new_groups)}
            merged_tools.update({n: s for n, s in new_tools.items() if n not in own_new})
            merged_levels = {**entry.levels, **own_new}
            if len(merged_tools) > MAX_TOOLS_PER_CONNECTOR:
                raise PermissionsError("Too many tools were changed at once.")
            if source_id not in entries and len(entries) >= MAX_CONNECTORS:
                raise PermissionsError("Too many connectors have settings.")
            saved = Entry(entry.defaults, merged_groups, merged_tools, _known_of(known) or entry.known, merged_levels, everything=entry.everything if everything is None else everything)  # `own` is never stored
            self._write({**entries, source_id: saved})
            return saved

    def remember(self, source_id: str, labels: dict[str, str]) -> None:
        """Keep the class each tool has now (from a listing), when it changed. Never writes over a damaged file: that would end the fail-closed state."""
        if not SOURCE_ID.match(source_id) or not labels or len(labels) > MAX_TOOLS_PER_CONNECTOR:
            return
        known = _known_of({n: self.label(source_id, n, lab) for n, lab in labels.items()})
        if not known:
            return
        with self._lock:
            entries = self._read()
            if self._damaged:
                return
            entry = self._entry(entries, source_id)
            if entry.known == known:
                return
            try:
                self._write({**entries, source_id: Entry(entry.defaults, entry.groups, entry.tools, known, entry.levels, everything=entry.everything)})
            except OSError:
                pass  # the class is a convenience for chats: a full disk must not stop a listing

    def set_defaults(self, source_id: str, defaults: str) -> None:
        """For a catalog or imported server: everything asks until the person opens Permissions (`strict`)."""
        if defaults not in (ADDED, STRICT):
            raise PermissionsError("defaults is 'added' or 'strict'")
        with self._lock:
            entries = self._read()
            if self._damaged:
                raise PermissionsError(DAMAGED_REFUSAL)
            entry = self._entry(entries, source_id)
            self._write({**entries, source_id: Entry(defaults, entry.groups, entry.tools, entry.known, entry.levels, everything=entry.everything)})

    def reset(self) -> None:
        """The person chose to start the settings again after the file was damaged: an empty file replaces it. The copy kept aside stays."""
        with self._lock:
            self._read()  # makes sure the damaged file has been copied aside first
            if not self._damaged:  # checked here, inside the lock: a file that was repaired meanwhile is never wiped
                raise PermissionsError("The permissions file is fine, so there is nothing to start again.")
            self._write({})


def _known_of(labels: dict[str, str]) -> dict[str, str]:
    return {name: group_of(label) for name, label in labels.items() if TOOL_NAME.match(name)}


def effective(entry: Entry, tool: str, read_label: str) -> str:
    group = group_of(read_label)
    if tool in entry.own:
        # a tool with a level of its own (running code as the person): Blocked when Reading OR Acting is (it can do both), else what the person chose for it, else ask.
        # It never follows an "Always allow" of a group, and an older file's per-tool Allow or Needs approval for it is not a choice of this level.
        if BLOCKED in {entry.groups.get(g) or default_setting(g, entry.defaults) for g in GROUPS} or entry.tools.get(tool) == BLOCKED:
            return BLOCKED  # (an older per-tool "blocked" still blocks: an upgrade never loosens)
        level = entry.levels.get(tool) or ASK
        if level == BLOCKED:
            return BLOCKED  # the level itself Blocked also beats the switch
        if entry.everything and tool not in entry.no_allow:
            return ALLOW  # the switch: Blocked (above) still wins, a tool that must always ask (below) still asks
        return ASK if level == ALLOW and tool in entry.no_allow else level  # a hand-edited file never loosens a tool that always asks
    own = entry.tools.get(tool)
    found = own if own is not None else entry.groups.get(group) or (ALLOW if tool in entry.default_allow else default_setting(group, entry.defaults))
    return ALLOW if entry.everything and found != BLOCKED and tool not in entry.no_allow else found


def group_setting(entry: Entry, labels: Collection[tuple[str, str]], group: str) -> str | None:
    """The one setting every tool of the group has, or None ("Mixed") when they differ, or None for an empty group."""
    members = [name for name, label in labels if group_of(label) == group]
    seen = {effective(entry, name, label) for name, label in labels if group_of(label) == group and name not in entry.own}
    if not seen and members:  # every tool of the group has a level of its own: the group's own setting is the one to show, not "Mixed"
        return entry.groups.get(group) or default_setting(group, entry.defaults)
    return seen.pop() if len(seen) == 1 else None


def _check_groups(raw: object) -> dict[str, str]:
    if raw is None:
        return {}
    if not isinstance(raw, dict) or not all(isinstance(g, str) for g in raw):
        raise PermissionsError("groups must say 'reads' or 'changes' and a setting for each.")
    for group, value in raw.items():
        if group not in GROUPS:
            raise PermissionsError("There are two groups: 'reads' and 'changes'.")
        if value not in SETTINGS:
            raise PermissionsError("A setting is 'blocked', 'ask' or 'allow'.")
    return dict(raw)


def _check_tools(raw: object) -> dict[str, str]:
    if raw is None:
        return {}
    if not isinstance(raw, dict) or len(raw) > MAX_TOOLS_PER_CONNECTOR:
        raise PermissionsError("tools must be a list of tool names, each with a setting.")
    for name, value in raw.items():
        if not isinstance(name, str) or not TOOL_NAME.match(name):
            raise PermissionsError("A tool name has letters, digits and . _ - only, at most 128.")
        if value not in SETTINGS:
            raise PermissionsError("A setting is 'blocked', 'ask' or 'allow'.")
    return dict(raw)
