"""What the scheduled consolidation changed in `me/` and how a person takes it back (me_consolidate.py writes, the Memory and Scheduled pages read and undo).

Only ONE file is ever written by the consolidation: `me/notes.md` (the notes kept for every chat; the person's own `rules.md` and `progress.md` are never touched).
Every write to it, by a run or by accepting a proposal, goes through `Changes.commit`, which

  1. keeps the old content with the 7d versions code (`Versions(me/).capture`), so the Files history holds it; if that cannot be done the write does not happen,
  2. copies the old bytes to `me/history/consolidate/<run>.before` (the copy Undo restores from; the version trail may archive, this file stays while the record does),
  3. writes the file atomically (write_private: owner-only, never through a link),
  4. writes the record `me/history/consolidate/<run>.json`: what was added (each line with the exact words it came from and the chat), what is only PROPOSED, the
     sha-256 of the file before and after, the writer and whether the words left this computer.

Undo puts the `.before` bytes back, byte for byte, but only while the file is still exactly what the run wrote (its sha-256): a note the person or the model changed since
is not silently lost, Undo says so instead. A file that did not exist before is removed again. A proposal is a line that contradicts something already in `me/`: it is never
written by the run. The person decides: "use it" writes it as a new, undoable change (and replaces the old line only when that line is in notes.md), "keep mine" remembers
the refusal so the same line is not offered again.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import threading
import time
from collections.abc import Callable
from pathlib import Path

from .chatdirs import ChatDirs
from .limits import CONSOLIDATE_DECLINE_DAYS, CONSOLIDATE_KEEP_RUNS, ME_NOTE_MAX_CHARS, NOTE_READ_MAX_BYTES, VERSION_MAX_BYTES
from .memory_files import BadRequest, Conflict, NotFound, _raw
from .memory_notes import _lock, _plain_folder
from .pins import fold_words
from .safefile import write_private
from .versions import Versions, VersionError

FOLDER = "consolidate"
TARGET = "notes.md"
RUN = re.compile(r"[0-9]{10,16}")
PROPOSAL = re.compile(r"p[0-9]{1,3}")


class Refused(BadRequest):
    """A change that was not made, in plain words (the file is too long, is not text, or its old content could not be kept)."""


class Full(Refused):
    """me/notes.md would pass the size limit: nothing was added. The person can remove lines (Memory, Learned from your chats) to make room."""


_record_locks: dict[str, threading.Lock] = {}
_record_guard = threading.Lock()


def _record_lock(run: str) -> threading.Lock:
    """One lock per change record: reading it, editing it and saving it back is one step (two answers to two proposals of one run must not overwrite each other).
    Always taken BEFORE the file's own lock."""
    with _record_guard:
        return _record_locks.setdefault(run, threading.Lock())


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def line_id(line: str) -> str:
    """A short name for one line of me/notes.md (its words, not its place, so it still names the line after others were removed)."""
    return hashlib.sha1(line.encode("utf-8")).hexdigest()[:10]  # noqa: S324  a label, not a secret


def line_of(text: str) -> str:
    """One note line as plain words: bullet and heading marks and spaces trimmed."""
    return re.sub(r"^[\s>*#+-]+", "", text).strip()


class Changes:
    def __init__(self, dirs: ChatDirs, clock: Callable[[], float] = time.time) -> None:
        self.dirs = dirs
        self.clock = clock

    @property
    def folder(self) -> Path:
        return self.dirs.me_history() / FOLDER

    @property
    def target(self) -> Path:
        return self.dirs.me_file(TARGET)

    # ---- reading

    def read_target(self) -> tuple[str, bool]:
        """(text, exists) of me/notes.md. Refuses a file too long to read whole or not UTF-8: it is never rewritten from a partial read."""
        found = _raw(self.dirs, self.target, NOTE_READ_MAX_BYTES)
        if found is None:
            return "", False
        data, cut = found
        if cut:
            raise Refused("me/notes.md is too long to change here, so nothing was saved")
        try:
            return data.decode("utf-8"), True
        except UnicodeDecodeError as error:
            raise Refused("me/notes.md is not plain text, so nothing was saved") from error

    def record(self, run: object) -> dict | None:
        if not isinstance(run, str) or not RUN.fullmatch(run):
            return None
        try:
            data = json.loads((self.folder / f"{run}.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        return data if isinstance(data, dict) and data.get("run") == run else None

    def runs(self) -> list[dict]:
        """Every change record, newest first (at most CONSOLIDATE_KEEP_RUNS: older ones are tidied away on each write)."""
        try:
            names = sorted((p.stem for p in self.folder.glob("*.json") if RUN.fullmatch(p.stem)), reverse=True)
        except OSError:
            return []
        return [r for name in names if (r := self.record(name)) is not None]

    @property
    def declined_file(self) -> Path:
        return self.folder / "declined.json"

    def _declined_all(self) -> list[dict]:
        try:
            data = json.loads(self.declined_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []
        return [d for d in data if isinstance(d, dict) and isinstance(d.get("words"), str)] if isinstance(data, list) else []

    def decline(self, text: str, why: str) -> None:
        """Remember a line the person refused ("keep" on a proposal: for good) or took back (Undo, Remove: for CONSOLIDATE_DECLINE_DAYS days, so a good line that had to
        go with a bad run is offered again later). Kept apart from the change records, so tidying old records never makes a refusal forgotten."""
        words = " ".join(fold_words(text))
        if not words:
            return
        _plain_folder(self.dirs, self.dirs.me_history(), "the folder of old copies")
        _plain_folder(self.dirs, self.folder, "the folder of consolidation records")
        self.dirs.me_history().mkdir(mode=0o700, parents=True, exist_ok=True)
        self.folder.mkdir(mode=0o700, exist_ok=True)
        with _lock(self.declined_file):
            kept = [d for d in self._declined_all() if d["words"] != words] + [{"words": words, "why": why, "at": self.clock()}]
            write_private(self.declined_file, json.dumps(kept[-500:]).encode("utf-8"))

    def declined(self) -> set[tuple[str, ...]]:
        """The lines (as folded words) not to offer now: refused for good, or taken back less than CONSOLIDATE_DECLINE_DAYS days ago."""
        now = self.clock()
        return {tuple(d["words"].split()) for d in self._declined_all() if d.get("why") == "kept" or now - float(d.get("at") or 0) < CONSOLIDATE_DECLINE_DAYS * 86400}

    def pending(self) -> list[tuple[str, dict]]:
        """(run, proposal) of every proposal still waiting for the person, newest first, from runs that were not undone."""
        return [(r["run"], p) for r in self.runs() if not r.get("undone") for p in r.get("proposals", []) if p.get("status") == "pending"]

    # ---- writing

    def _save(self, record: dict) -> None:
        write_private(self.folder / f"{record['run']}.json", json.dumps(record, indent=1, ensure_ascii=False).encode("utf-8"))

    def _new_run(self) -> str:
        run = str(int(self.clock() * 1000))
        while (self.folder / f"{run}.json").exists():
            run = str(int(run) + 1)
        return run

    def _prune(self) -> None:
        """Keep the newest CONSOLIDATE_KEEP_RUNS records. An older one goes with its byte copy (so it can no longer be undone: the screens say so), but never one that
        still has a proposal waiting for the person."""
        try:
            names = sorted(p.stem for p in self.folder.glob("*.json") if RUN.fullmatch(p.stem))
        except OSError:
            return
        for old in names[: max(len(names) - CONSOLIDATE_KEEP_RUNS, 0)]:
            record = self.record(old)
            if record is not None and any(p.get("status") == "pending" for p in record.get("proposals", [])) and not record.get("undone"):
                continue
            for suffix in (".json", ".before"):
                try:
                    os.unlink(self.folder / f"{old}{suffix}")
                except OSError:
                    pass

    def commit(self, edit: Callable[[str], str | None], meta: dict, who: str, finish: Callable[[dict], object] | None = None) -> dict | None:
        """Change me/notes.md with `edit(current text) -> new text` (None or the same text: nothing to do). Returns the saved record, or None when nothing changed.
        `meta` carries added, proposals, writer, external, scopes. Raises Refused when the file cannot be changed safely (nothing was written then)."""
        with _lock(self.target):
            text, existed = self.read_target()
            new = edit(text)
            if new is None or new == text:
                return None
            if len(new) > ME_NOTE_MAX_CHARS:
                raise Full(f"What Margin knows about you is full ({ME_NOTE_MAX_CHARS:,} characters): remove some lines under Memory, Learned from your chats, so it can add more")
            _plain_folder(self.dirs, self.dirs.me, "your notes folder")
            _plain_folder(self.dirs, self.dirs.me_history(), "the folder of old copies")
            _plain_folder(self.dirs, self.folder, "the folder of consolidation records")
            self.dirs.me.mkdir(parents=True, exist_ok=True)
            self.dirs.me_history().mkdir(mode=0o700, exist_ok=True)
            self.folder.mkdir(mode=0o700, exist_ok=True)
            run = self._new_run()
            before = text.encode("utf-8")
            if existed:
                try:
                    Versions(self.dirs.me, cap=VERSION_MAX_BYTES).capture(TARGET, f"consolidate:{who}:{run}")  # 7d: the old content is kept, or the write does not happen
                except VersionError as error:
                    raise Refused(str(error)) from error
                write_private(self.folder / f"{run}.before", before)
            after = new.encode("utf-8")
            write_private(self.target, after)
            record = {"version": 1, "run": run, "at": self.clock(), "kind": who, "file": TARGET, "before": {"exists": existed, "sha": sha(before)},
                      "after": {"sha": sha(after)}, "undone": None, **meta}
            if finish is not None:
                finish(record)
            self._save(record)
        self._prune()
        return record

    def note(self, meta: dict, who: str) -> dict:
        """A run that wrote nothing but has something to show (proposals): a record with no before and after, so Undo has nothing to undo."""
        _plain_folder(self.dirs, self.dirs.me_history(), "the folder of old copies")
        _plain_folder(self.dirs, self.folder, "the folder of consolidation records")
        self.dirs.me_history().mkdir(mode=0o700, parents=True, exist_ok=True)
        self.folder.mkdir(mode=0o700, exist_ok=True)
        record = {"version": 1, "run": self._new_run(), "at": self.clock(), "kind": who, "file": TARGET, "before": None, "after": None, "undone": None, **meta}
        self._save(record)
        self._prune()
        return record

    def undo(self, run: object) -> dict:
        """Put me/notes.md back to what it was before this run, byte for byte. NotFound for an unknown run, BadRequest when it was already undone, Conflict when the
        file is no longer what the run wrote (a later run or removal changed it: Undo would lose that, so remove the one line you do not want instead). The old content
        is kept by the versions code before it is replaced or removed, as for every write."""
        if not isinstance(run, str) or not RUN.fullmatch(run):
            raise NotFound("that change is gone")
        with _record_lock(run):
            record = self.record(run)
            if record is None:
                raise NotFound("that change is gone")
            if record.get("undone"):
                raise BadRequest("that change was already undone")
            if record.get("after") is None:
                raise BadRequest("that run wrote nothing, so there is nothing to undo")
            with _lock(self.target):
                found = _raw(self.dirs, self.target, NOTE_READ_MAX_BYTES + 1)
                current = found[0] if found is not None else b""
                if sha(current) != record["after"]["sha"]:
                    raise Conflict("this can no longer be undone as a whole, because the notes changed after it. You can still remove any single line you do not want")
                old = b""
                if record["before"]["exists"]:
                    try:
                        old = (self.folder / f"{record['run']}.before").read_bytes()
                    except OSError as error:
                        raise Refused("the saved copy of the old file is gone, so it cannot be put back") from error
                    if sha(old) != record["before"]["sha"]:
                        raise Refused("the saved copy of the old file was damaged, so it was not put back")
                try:
                    Versions(self.dirs.me, cap=VERSION_MAX_BYTES).capture(TARGET, f"consolidate:undo:{record['run']}")  # what is there now is kept, even when the file is about to go
                except VersionError as error:
                    raise Refused(str(error)) from error
                if record["before"]["exists"]:
                    write_private(self.target, old)
                else:
                    try:
                        os.unlink(self.target)
                    except FileNotFoundError:
                        pass
                record["undone"] = self.clock()
                self._save(record)
        for item in record.get("added", []):
            if isinstance(item.get("text"), str):
                self.decline(item["text"], "undone")
        return record

    # ---- the lines of me/notes.md, and taking one out

    def lines(self) -> list[dict]:
        """Every line of me/notes.md as {id, text, quote, chat, scope, run}: where it came from when a record of this module added it."""
        text, _ = self.read_target()
        origin: dict[str, dict] = {}
        for record in reversed(self.runs()):
            if record.get("undone"):
                continue
            for item in record.get("added", []):
                if isinstance(item.get("text"), str):
                    origin[line_id(item["text"])] = {**item, "run": record["run"]}
        out = []
        for row in text.split("\n"):
            line = line_of(row)
            if line:
                out.append({"id": line_id(line), "text": line, "quote": None, "chat": None, "scope": None, "run": None, **{k: v for k, v in origin.get(line_id(line), {}).items() if k in ("quote", "chat", "scope", "run")}})
        return out

    def remove_line(self, ident: object) -> dict:
        """Take one line out of me/notes.md as its own change: the old content is kept by the versions code and the change can be undone like any other (while nothing
        newer changed the file). The line is not offered again for a while."""
        if not isinstance(ident, str) or not re.fullmatch(r"[0-9a-f]{10}", ident):
            raise NotFound("that line is gone")
        gone: list[str] = []

        def edit(text: str) -> str | None:
            rows = text.split("\n")
            for i, row in enumerate(rows):
                if line_of(row) and line_id(line_of(row)) == ident:
                    gone.append(line_of(row))
                    del rows[i]
                    return "\n".join(rows)
            return None

        record = self.commit(edit, {"added": [], "removed": [], "proposals": [], "writer": None, "external": False, "scopes": []}, "remove", lambda r: r.update(removed=[{"id": "r1", "text": gone[0]}]))
        if record is None:
            raise NotFound("that line is gone")
        self.decline(gone[0], "removed")
        return record

    def resolve(self, run: object, pid: object, action: object) -> dict:
        """The person's answer to one proposal. "use": write the line (as a new change they can undo; the line it contradicts is replaced only when it is in notes.md).
        "keep": keep what is there and never offer this line again. Returns the record of the run the proposal came from. Reading the record, writing the file and saving
        the answer are one step under the record's lock, so two answers (a double click, two windows) never both write the line."""
        if not isinstance(run, str) or not RUN.fullmatch(run) or not isinstance(pid, str) or not PROPOSAL.fullmatch(pid):
            raise NotFound("that proposal is gone")
        if action not in ("use", "keep"):
            raise BadRequest("the answer must be use or keep")
        with _record_lock(run):
            record = self.record(run)
            if record is None:
                raise NotFound("that proposal is gone")
            proposal = next((p for p in record.get("proposals", []) if p.get("id") == pid), None)
            if proposal is None:
                raise NotFound("that proposal is gone")
            if proposal.get("status") != "pending":
                raise BadRequest("that proposal was already answered")
            if record.get("undone"):
                raise BadRequest("that run was undone, so its proposals are closed")
            if action == "use":
                against = proposal.get("against") or {}
                old = against.get("line") if against.get("file") == TARGET and isinstance(against.get("line"), str) else None
                added = {k: proposal[k] for k in ("text", "quote", "chat", "scope") if k in proposal}

                def edit(text: str) -> str | None:
                    kept = [row for row in text.split("\n") if old is None or line_of(row) != old]
                    body = "\n".join(kept).rstrip("\n")
                    return (body + "\n" if body else "") + f"- {proposal['text']}\n"

                made = self.commit(edit, {"added": [added], "proposals": [], "writer": record.get("writer"), "external": record.get("external", False), "scopes": record.get("scopes", []),
                                          "from": {"run": record["run"], "proposal": pid}, "replaced": old}, "proposal")
                proposal["status"] = "used"
                proposal["usedRun"] = made["run"] if made else None
            else:
                proposal["status"] = "kept"
                self.decline(proposal["text"], "kept")
            self._save(record)
        return record


def describe(record: dict) -> dict:
    """What a page may show of one record: the lines added, the proposals (each with the line it contradicts), who wrote them and whether the person can still undo."""
    return {"run": record["run"], "at": record["at"], "kind": record.get("kind", "run"), "writer": record.get("writer"), "writerLabel": record.get("writerLabel"),
            "external": bool(record.get("external")), "scopes": record.get("scopes", []), "added": record.get("added", []), "proposals": record.get("proposals", []),
            "wrote": record.get("after") is not None, "undone": record.get("undone"), "replaced": record.get("replaced"), "from": record.get("from"), "removed": record.get("removed", []),
            "full": bool(record.get("full"))}
