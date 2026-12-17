"""The one-time move of the data folder into workspaces (docs/plans/workspaces.md section 9). Run by a person, never by the store.

    python -m chatstore.workspaces_migrate --data-dir DIR                     dry run: writes the plan and a report, changes nothing else
    python -m chatstore.workspaces_migrate --data-dir DIR --apply --confirm ID    the move, with the id the dry run printed
    python -m chatstore.workspaces_migrate --data-dir DIR --apply             finishes an apply that was interrupted
    python -m chatstore.workspaces_migrate --data-dir DIR --rollback          puts every moved thing back
    python -m chatstore.workspaces_migrate --data-dir DIR --abandon           gives up a half-done migration whose plan file is lost (moves nothing, keeps the backup)

There is no default folder: it can never be pointed at ~/.margin by accident, and it refuses ~/.margin when a test is running.
`--apply` needs the plan id of a dry run on the SAME data (any change since then gives another id and a refusal), and refuses while a store runs
(the store's lock is held for the whole move). Only folders are renamed, nothing is copied, overwritten or deleted. Every step is written to
`migrations/workspaces-v1/journal.jsonl` BEFORE it is done and again AFTER, so a crash is finished by running `--apply` again, and `--rollback`
can undo each step from what the journal recorded. chats.db is copied first (SQLite's backup API) to `chats.db.before-<plan id>`; rollback never restores
it wholesale, it puts back only the fields it changed, so chats made since are kept. Applying the same plan id again (after a rollback, with the database
changed in a way the plan does not cover) moves the older copy aside to `chats.db.before-<plan id>.1` (the lowest free number: `.2`, `.3`, ... later), never
overwrites it and never deletes it (a copy that already equals the database is left alone): each is a full copy of the database, kept for good, so they take disk space until a person removes them.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sqlite3
import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path

from .chatdirs import RESERVED_WORKSPACES, WORKSPACE_ID, ChatDirs, real_dir
from .instance import AlreadyRunning, acquire_lock
from .workspaces import ME, name_taken, write_whole
from .workspaces_plan import LINK, Op, Plan, build_plan, hash_tree, plan_from_json, present

JOURNAL = "journal.jsonl"
ARCHIVED = re.compile(r"journal\.(\d+)\.jsonl")
MISSING = "<missing>"  # in the journal: the field was not there


class Refused(RuntimeError):
    """The migration will not start (or go on), and says why. Nothing was changed."""


class SimulatedCrash(RuntimeError):
    """Raised by the tests' crash points; a real crash leaves the same journal."""


@dataclass
class ApplyResult:
    ok: bool = True
    conflicts: list[str] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)
    verified_files: int = 0
    journal_lines: int = 0
    resumed: bool = False


@dataclass
class RollbackResult:
    ok: bool = True
    problems: list[str] = field(default_factory=list)


def plan_file(plan_id: str) -> str:
    return f"plan.{plan_id}.json"


def archived_numbers(record: Path) -> list[int]:
    """The numbers of the finished applies whose journals were set aside (journal.1.jsonl, ...), lowest first."""
    return sorted(int(found.group(1)) for name in os.listdir(record) if (found := ARCHIVED.fullmatch(name))) if record.is_dir() else []


def applied_plan(record: Path, lines: list[dict[str, object]]) -> Plan:
    """The plan this journal's apply began with: the file saved under the id on its begin line, and only if it still hashes to that id."""
    begun = next((r.get("plan") for r in lines if r.get("t") == "begin"), None)
    if not isinstance(begun, str):
        raise Refused("the journal has no begin line: nothing was changed (--abandon sets the journal aside)")
    try:
        plan = plan_from_json(json.loads((record / plan_file(begun)).read_text(encoding="utf-8")))
    except (OSError, ValueError) as error:
        raise Refused(f"the plan this apply began with ({begun}) cannot be read ({type(error).__name__}): nothing was changed. Put {plan_file(begun)} back, or give the half-done migration up with --abandon") from None
    if plan.plan_id != begun:
        raise Refused(f"{plan_file(begun)} is not the plan that was applied (it hashes to {plan.plan_id}): nothing was changed")
    return plan


def migration_half_done(root: Path) -> bool:
    """An apply was begun and neither finished nor rolled back: the store must not start on this folder."""
    lines = read_journal(record_dir(root) / JOURNAL)
    if any(r.get("t") == "rollback-begin" for r in lines) and not any(r.get("t") == "rolledback" for r in lines):
        return True  # a rollback was started and not finished: folders and database fields may disagree
    return any(r.get("t") == "begin" for r in lines) and not any(r.get("t") in ("finish", "rolledback") for r in lines)


def record_dir(root: Path) -> Path:
    return ChatDirs.at(root).migrations


def refuse_real_folder(root: Path) -> None:
    """A test must never run this on the person's own data."""
    if os.environ.get("PYTEST_CURRENT_TEST"):
        real = {os.path.realpath(Path.home() / name) for name in (".margin", ".llama-ui-lab")}
        if os.path.realpath(root) in real:
            raise Refused("this is the real data folder and a test is running: refused")


# ---- the journal ---------------------------------------------------------------------------------------------------------------------

class Journal:
    def __init__(self, path: Path, crash_after_line: int | None = None) -> None:
        self.path, self.lines, self.crash_after_line = path, 0, crash_after_line

    def write(self, record: dict[str, object]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        if self.path.parent.is_symlink() or self.path.parent.parent.is_symlink():
            raise Refused(f"{self.path.parent} is a link: the journal is never written through a link. Nothing more was changed")
        try:
            fd = os.open(self.path, os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW, 0o644)
        except OSError as error:
            raise Refused(f"the journal {self.path.name} cannot be opened without following a link ({type(error).__name__}). Nothing more was changed") from None
        with os.fdopen(fd, "a", encoding="utf-8") as handle:
            handle.write(json.dumps(record, sort_keys=True) + "\n")
            handle.flush()
            os.fsync(handle.fileno())
        self.lines += 1
        if self.crash_after_line is not None and self.lines == self.crash_after_line:
            raise SimulatedCrash(f"crash after journal line {self.lines}")


def read_journal(path: Path) -> list[dict[str, object]]:
    lines: list[dict[str, object]] = []
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return lines
    for raw in text.splitlines():
        try:
            record = json.loads(raw)
        except json.JSONDecodeError:
            continue  # a line cut short by a crash: the step it began is checked on disk
        if isinstance(record, dict):
            lines.append(record)
    return lines


# ---- the steps --------------------------------------------------------------------------------------------------------------------------

class Conflict(Exception):
    pass


def make_parents(root: Path, parents: Sequence[str]) -> None:
    for parent in parents:
        (root / parent).mkdir(exist_ok=True)


def do_rename(root: Path, op: Op) -> str:
    """Rename one folder or file. Names are compared exactly (NOTES.md to notes.md is a real change on a disk that ignores case)."""
    src, dst = root / op.src, root / op.dst
    have_src, have_dst = present(src), present(dst)
    if have_dst and not have_src:
        return "already"  # a crash after the rename and before its done line
    if have_src and not have_dst:
        make_parents(root, op.parents)
        try:
            os.rename(src, dst)  # one disk: atomic, nothing is copied
        except OSError as error:
            raise Conflict(f"{op.src}: the disk refused the move to {op.dst} ({type(error).__name__}), so nothing was moved") from None
        return "done"
    if have_src and have_dst:
        raise Conflict(f"{op.src}: {op.dst} already exists, so nothing was moved")
    raise Conflict(f"{op.src}: not found, and {op.dst} is not there either")


def do_write(root: Path, op: Op) -> str:
    path = root / op.dst
    if present(path):
        if path.read_text(encoding="utf-8") == op.text:
            return "already"
        raise Conflict(f"{op.dst}: a different file is already there, so nothing was written")
    if name_taken(path):
        raise Conflict(f"{op.dst}: a file whose name differs only in case is already there, so nothing was written")
    make_parents(root, op.parents)
    write_whole(path, op.text)
    return "done"


def do_symlink(root: Path, op: Op) -> str:
    path = root / op.dst
    if path.is_symlink() and os.readlink(path) == op.text:
        return "already"
    if present(path):
        raise Conflict(f"{op.dst}: something is already at this path, so no link was made")
    os.symlink(op.text, path)
    return "done"


def conversation_docs(db: sqlite3.Connection, convs: Sequence[str]) -> dict[str, dict[str, object]]:
    found: dict[str, dict[str, object]] = {}
    for conv in convs:
        row = db.execute("SELECT data FROM docs WHERE tbl='conversations' AND id=?", (conv,)).fetchone()
        if row is not None:
            doc = json.loads(row[0])
            if isinstance(doc, dict):
                found[conv] = doc
    return found


def old_values(root: Path, op: Op) -> dict[str, dict[str, object]]:
    """What the fields were before: kept in the journal so a rollback can put them back."""
    db = sqlite3.connect(root / "chats.db")
    try:
        docs = conversation_docs(db, sorted(set(op.set_ws) | set(op.clear_cwd)))
    finally:
        db.close()
    return {c: {"workspaceId": d.get("workspaceId", MISSING), "cwd": d.get("cwd", MISSING)} for c, d in docs.items()}


def change_database(root: Path, edits: dict[str, dict[str, object]]) -> None:
    """One transaction: every conversation in `edits` gets the fields given (MISSING removes a field). All or nothing."""
    db = sqlite3.connect(root / "chats.db", timeout=30)
    try:
        db.execute("BEGIN IMMEDIATE")
        for conv, fields in edits.items():
            row = db.execute("SELECT data FROM docs WHERE tbl='conversations' AND id=?", (conv,)).fetchone()
            if row is None:
                continue
            doc = json.loads(row[0])
            for key, value in fields.items():
                if value == MISSING:
                    doc.pop(key, None)
                else:
                    doc[key] = value
            db.execute("UPDATE docs SET data=? WHERE tbl='conversations' AND id=?", (json.dumps(doc), conv))
        db.execute("COMMIT")
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()


def database_edits(op: Op, old: dict[str, dict[str, object]]) -> dict[str, dict[str, object]]:
    edits: dict[str, dict[str, object]] = {}
    for conv, ws in op.set_ws.items():
        edits.setdefault(conv, {})["workspaceId"] = ws
    for conv in op.clear_cwd:
        edits.setdefault(conv, {})["cwd"] = MISSING
    return {c: e for c, e in edits.items() if c in old}


Digest = tuple[int, int]  # (row count, sum of the row hashes mod 2**256)
_MODULUS = 1 << 256


def _encode_cell(value: object) -> bytes:
    """A canonical, unambiguous encoding: a type tag, then the length and bytes, so NULL, '', b'', 0 and '0' all differ."""
    if value is None:
        return b"n"
    if isinstance(value, bool):  # not produced by sqlite3, but never let it pass as an int by accident
        return b"i" + str(int(value)).encode()
    if isinstance(value, int):
        return b"i" + str(value).encode() + b";"
    if isinstance(value, float):
        return b"f" + value.hex().encode() + b";"
    if isinstance(value, bytes):
        return b"b" + str(len(value)).encode() + b":" + value
    if isinstance(value, str):
        raw = value.encode("utf-8", "surrogatepass")
        return b"t" + str(len(raw)).encode() + b":" + raw
    raise sqlite3.Error(f"unexpected cell type {type(value).__name__}")


def _table_digest(db: sqlite3.Connection, table: str) -> Digest:
    """Hashes each row alone and adds the hashes up: bounded memory, and the order the rows are read in does not matter (a copy made by the backup API
    can lay rows out differently; that is not a real difference)."""
    count, total = 0, 0
    quoted = '"' + table.replace('"', '""') + '"'
    for row in db.execute(f"SELECT * FROM {quoted}"):
        h = hashlib.sha256()
        for cell in row:
            h.update(_encode_cell(cell))
        count += 1
        total = (total + int.from_bytes(h.digest(), "big")) % _MODULUS
    return count, total


def _fingerprint(path: Path, flags: str) -> tuple[list[tuple[str, str, str, str | None]], dict[str, Digest]]:
    """The schema (every table, index, view and trigger, sorted) and one digest per table. Streams the rows; never holds a dump."""
    db = sqlite3.connect(f"file:{path}?{flags}", uri=True)
    try:
        schema = sorted(db.execute("SELECT type, name, tbl_name, sql FROM sqlite_master"), key=lambda r: tuple("" if c is None else c for c in r))
        tables = [name for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
        return [(t, n, tn, sql) for t, n, tn, sql in schema], {name: _table_digest(db, name) for name in tables}
    finally:
        db.close()


def differing_parts(first: Path, second: Path) -> list[str]:
    """Names of what differs ('schema' and/or table names) between two SQLite databases; empty when they hold the same rows. Unreadable raises sqlite3.Error."""
    schema_a, rows_a = _fingerprint(first, "mode=ro&immutable=1")  # the old backup is a finished file: immutable leaves no -shm or -wal beside it
    schema_b, rows_b = _fingerprint(second, "mode=ro")
    parts = ["schema"] if schema_a != schema_b else []
    parts += sorted(name for name in rows_a.keys() | rows_b.keys() if rows_a.get(name) != rows_b.get(name))
    return parts


def same_content(first: Path, second: Path) -> bool:
    """True when both files are SQLite databases holding the same schema and rows (a backup is not byte-equal to its source). Unreadable counts as different."""
    try:
        return not differing_parts(first, second)
    except (sqlite3.Error, UnicodeError):
        return False


def backup_database(root: Path, plan_id: str) -> None:
    """Back up chats.db to chats.db.before-<id>. This runs before any step has changed chats.db (also on a resume), so it can always be made again:
    an older copy under that name is moved aside to the lowest free .1, .2, ... (never overwritten), unless it already holds the current database."""
    source, target = root / "chats.db", record_dir(root) / f"chats.db.before-{plan_id}"
    if not source.is_file():
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        if same_content(target, source):
            return  # already the copy of this very state (a crash between the copy and its done line)
        n = 1
        while True:
            moved = target.with_name(f"{target.name}.{n}")
            if not moved.exists():
                os.replace(target, moved)
                break
            n += 1
    temp = target.with_name(target.name + ".tmp")
    temp.unlink(missing_ok=True)
    src = sqlite3.connect(source)
    dst = sqlite3.connect(temp)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()
    os.replace(temp, target)


def verify(root: Path, plan: Plan, result: ApplyResult) -> None:
    """Every file the plan tracked is at its final place with the same SHA-256 (links: the same target)."""
    for rel, expected in plan.expected.items():
        path = root / rel
        if expected.startswith(LINK):
            ok = path.is_symlink() and os.readlink(path) == expected[len(LINK):]
        else:
            ok = path.is_file() and not path.is_symlink() and hash_tree(path).get("") == expected
        if ok:
            result.verified_files += 1
        else:
            result.missing.append(rel)
    db = sqlite3.connect(f"file:{root / 'chats.db'}?mode=ro", uri=True) if (root / "chats.db").is_file() else None
    if db is not None:
        try:
            for conv, text in db.execute("SELECT id, data FROM docs WHERE tbl='conversations'"):
                doc = json.loads(text)
                ws = doc.get("workspaceId") if isinstance(doc, dict) else None
                good = isinstance(ws, str) and (ws == ME or (ws not in RESERVED_WORKSPACES and WORKSPACE_ID.fullmatch(ws) is not None and (ChatDirs.at(root).workspace(ws) / "workspace.json").is_file()))
                if not good:
                    result.problems.append(f"{conv}: no workspace with a record")
        finally:
            db.close()


def report_text(plan: Plan, headline: str, plan_id: str, result: ApplyResult | None = None) -> str:
    """Counts and names only: never a file's contents."""
    projects = [w for w in plan.workspaces if w.project]
    lines = [f"# Workspaces migration: {headline}", "", f"Plan id: `{plan_id}`", ""]
    lines += [f"- workspaces to make: {len(plan.workspaces)} ({len(projects)} projects, {len(plan.workspaces) - len(projects)} implicit)",
              f"- conversations placed: {len(plan.assign)} (`me`: {sum(1 for w in plan.assign.values() if w == 'me')})",
              f"- steps: {len(plan.ops)} (renames {sum(1 for o in plan.ops if o.kind == 'rename')}, files written {sum(1 for o in plan.ops if o.kind == 'write')}, links {sum(1 for o in plan.ops if o.kind == 'symlink')}, database {sum(1 for o in plan.ops if o.kind == 'db')})",
              f"- files whose SHA-256 is checked after the move: {len(plan.expected)}",
              f"- data-folder `cwd` values to clear: {len(plan.clear_cwd)}", ""]
    for project in projects:
        lines.append(f"- project `{project.id}`: {len(project.chats)} chats, folders: {', '.join(str(f['path']) for f in project.folders) or 'none'}" + (" (from the old folder notes)" if project.legacy_dir else ""))
    for title, items in (("Conflicts (left where they were, nothing overwritten)", plan.conflicts), ("Left in place for the later cleanup", plan.legacy), ("Notes", plan.notes)):
        if items:
            lines += ["", f"## {title}", ""] + [f"- {item}" for item in items]
    if result is not None:
        lines += ["", "## Result", "", f"- {result.verified_files} files checked at their new places, {len(result.missing)} missing",
                  f"- conflicts: {len(result.conflicts)}, problems: {len(result.problems)}", f"- verdict: {'clean' if result.ok else 'NOT clean: read the lists above and below'}"]
        lines += [f"- missing: {m}" for m in result.missing] + [f"- problem: {p}" for p in result.problems]
    return "\n".join(lines) + "\n"


# ---- the commands -----------------------------------------------------------------------------------------------------------------------

def dry_run(root: Path, extra_folders: Sequence[Path] = ()) -> Plan:
    """Make the plan and write it with a report. Changes nothing else (the plan and report are the migration's own record)."""
    refuse_real_folder(root)
    record = record_dir(root)
    if migration_half_done(root):
        raise Refused("an apply was started and not finished: run --apply to finish it, --rollback to undo it, or --abandon if its plan file is lost")
    plan = build_plan(root, extra_folders)
    write_whole(record / "plan.json", plan.to_text() + "\n")
    write_whole(record / "report.md", report_text(plan, "dry run (nothing was changed)", plan.plan_id))
    return plan


def apply(root: Path, confirm: str | None = None, extra_folders: Sequence[Path] = (), crash_after_line: int | None = None, crash_after_action: int | None = None) -> ApplyResult:
    refuse_real_folder(root)
    try:
        lock = acquire_lock(root)
    except AlreadyRunning as error:
        raise Refused(f"a Margin store is running with this data folder: stop it first. ({error})") from None
    try:
        return _apply_locked(root, confirm, extra_folders, crash_after_line, crash_after_action)
    finally:
        lock.release()


def _apply_locked(root: Path, confirm: str | None, extra: Sequence[Path], crash_line: int | None, crash_action: int | None) -> ApplyResult:
    record = record_dir(root)
    path = record / JOURNAL
    lines = read_journal(path)
    started = any(r.get("t") == "begin" for r in lines)
    finished = any(r.get("t") == "finish" for r in lines)
    result = ApplyResult()
    if started and not finished:
        plan = applied_plan(record, lines)  # finish exactly what was begun
        result.resumed = True
    else:
        plan = build_plan(root, extra)
        if not confirm:
            raise Refused("apply needs --confirm with the plan id a dry run printed")
        if confirm != plan.plan_id:
            raise Refused(f"the folders changed since that dry run (its plan id was {confirm}, now {plan.plan_id}): run the dry run again and read it")
        if finished:
            if not plan.ops:
                result.journal_lines = len(lines)
                result.conflicts = list(plan.conflicts)
                result.ok = not plan.conflicts
                return result  # nothing left to do
            numbers = archived_numbers(record)
            path.rename(record / f"journal.{numbers[-1] + 1 if numbers else 1}.jsonl")  # an earlier, finished run: keep its record
            lines = []
        write_whole(record / plan_file(plan.plan_id), plan.to_text() + "\n")  # saved under its id: a later dry run cannot replace it
    journal = Journal(path, crash_line)
    journal.lines = len(lines) if result.resumed else 0
    state = {str(r["op"]): str(r["t"]) for r in lines if "op" in r and isinstance(r.get("t"), str)}
    old_of = {str(r["op"]): r.get("old") for r in lines if r.get("t") == "intent" and r.get("old") is not None}
    if not result.resumed:
        journal.write({"t": "begin", "plan": plan.plan_id, "ops": len(plan.ops)})
    actions = 0
    if state.get("backup") != "done":  # an intent without its done line (a crash in between) makes the backup again
        journal.write({"t": "intent", "op": "backup"})
        backup_database(root, plan.plan_id)
        journal.write({"t": "done", "op": "backup"})
    for op in plan.ops:
        if state.get(op.id) == "done":
            continue
        record_intent: dict[str, object] = {"t": "intent", "op": op.id, "kind": op.kind, "src": op.src, "dst": op.dst}
        old: dict[str, dict[str, object]] = {}
        if op.kind == "db":
            recorded = old_of.get(op.id)
            old = recorded if isinstance(recorded, dict) else old_values(root, op)
            record_intent["old"] = old
        if state.get(op.id) != "intent":
            journal.write(record_intent)
        try:
            if op.kind == "rename":
                outcome = do_rename(root, op)
            elif op.kind == "write":
                outcome = do_write(root, op)
            elif op.kind == "symlink":
                outcome = do_symlink(root, op)
            elif op.kind == "db":
                change_database(root, database_edits(op, old))
                outcome = "done"
            else:
                raise Conflict(f"unknown step {op.kind}")
        except Conflict as error:
            result.conflicts.append(str(error))
            journal.write({"t": "conflict", "op": op.id, "why": str(error)})
            continue
        actions += 1
        if crash_action is not None and actions == crash_action:
            raise SimulatedCrash(f"crash after action {actions}")
        journal.write({"t": "done", "op": op.id, "outcome": outcome})
    result.conflicts = sorted(set(result.conflicts) | set(plan.conflicts))
    verify(root, plan, result)
    result.ok = not result.conflicts and not result.missing and not result.problems
    journal.write({"t": "finish", "ok": result.ok, "verified": result.verified_files})
    result.journal_lines = journal.lines
    write_whole(record / "report.md", report_text(plan, "applied", plan.plan_id, result))
    return result


def undo_step(root: Path, op: Op, old: dict[str, dict[str, object]], problems: list[str]) -> None:
    src, dst = root / op.src, root / op.dst
    if op.kind == "rename":
        if present(dst) and not present(src):
            os.rename(dst, src)
        elif present(dst) and present(src):
            problems.append(f"{op.dst}: not moved back, {op.src} exists again")
    elif op.kind == "symlink":
        if dst.is_symlink() and os.readlink(dst) == op.text:
            dst.unlink()
    elif op.kind == "write":
        if present(dst) and dst.read_text(encoding="utf-8") == op.text:
            dst.unlink()
        elif present(dst):
            problems.append(f"{op.dst}: changed since it was written, so it was left")
    elif op.kind == "db" and old:
        change_database(root, {conv: dict(values) for conv, values in old.items()})
    for parent in reversed(op.parents):  # the folders this step made, when they are empty again
        try:
            (root / parent).rmdir()
        except OSError:
            pass


def chat_ids_in(folder: Path) -> list[str]:
    try:
        return sorted(name for name in os.listdir(folder) if real_dir(folder / name))
    except OSError:
        return []


def lost_its_workspace(root: Path, conv: str) -> bool:
    """Is there a conversation with this id that has no workspaceId now (the rollback took it away)?"""
    if not (root / "chats.db").is_file():
        return False
    db = sqlite3.connect(f"file:{root / 'chats.db'}?mode=ro", uri=True)
    try:
        docs = conversation_docs(db, [conv])
    finally:
        db.close()
    return conv in docs and not docs[conv].get("workspaceId")


def bring_back_late_chats(root: Path, plan: Plan, problems: list[str]) -> None:
    """A chat folder that came into a workspace after the apply (a chat made or used since) goes to `chats/<chat>` when the rollback has taken
    its workspace away, so the workspace folder can go and nothing is stranded."""
    dirs = ChatDirs.at(root)
    for project in plan.workspaces:
        chats = dirs.workspace_chats(project.id)
        for conv in chat_ids_in(chats):
            if not lost_its_workspace(root, conv):
                continue  # it still belongs there, or it is not a chat of Margin's: left for remove_made_folders to report
            target = dirs.chats / conv
            if present(target):
                problems.append(f"{rel_to(root, chats / conv)}: not moved back, {rel_to(root, target)} exists")
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            os.rename(chats / conv, target)


def rel_to(root: Path, path: Path) -> str:
    return str(path.relative_to(root))


def remove_made_folders(root: Path, plan: Plan, problems: list[str]) -> None:
    """The folders the apply made go when they are empty. A folder that is not empty (something was put there since) is reported, never deleted."""
    made = {parent for op in plan.ops for parent in op.parents}
    for project in plan.workspaces:
        dirs = ChatDirs.at(root)
        made.update({rel_to(root, dirs.workspace(project.id)), rel_to(root, dirs.workspace_chats(project.id))})
    for parent in sorted(made, key=lambda name: (-name.count("/"), name)):
        folder = root / parent
        if not folder.is_dir() or folder.is_symlink():
            continue
        try:
            folder.rmdir()
        except OSError:
            problems.append(f"{parent}: left in place, it is not empty (something was put there after the apply)")


def rollback(root: Path) -> RollbackResult:
    refuse_real_folder(root)
    try:
        lock = acquire_lock(root)
    except AlreadyRunning as error:
        raise Refused(f"a Margin store is running with this data folder: stop it first. ({error})") from None
    try:
        record = record_dir(root)
        lines = read_journal(record / JOURNAL)
        result = RollbackResult()
        if any(r.get("t") == "rolledback" for r in lines) and (record / JOURNAL).exists():
            # A previous rollback wrote its rolledback line but was interrupted before the rename: finish the rename, undo nothing.
            (record / JOURNAL).rename(record / f"journal.rolledback-{len(list(record.glob('journal.rolledback-*'))) + 1}.jsonl")
            result.ok = True
            return result
        if not any(r.get("t") == "begin" for r in lines) or any(r.get("t") == "rolledback" for r in lines):
            numbers = archived_numbers(record)  # the last apply was rolled back: the one before it is next
            if not numbers or (record / JOURNAL).exists() and not any(r.get("t") == "rolledback" for r in lines):
                raise Refused("there is nothing to roll back")
            if (record / JOURNAL).exists():
                (record / JOURNAL).rename(record / f"journal.rolledback-{len(list(record.glob('journal.rolledback-*'))) + 1}.jsonl")
            (record / f"journal.{numbers[-1]}.jsonl").rename(record / JOURNAL)
            lines = read_journal(record / JOURNAL)
        plan = applied_plan(record, lines)
        if not any(r.get("t") == "rollback-begin" for r in lines):
            Journal(record / JOURNAL).write({"t": "rollback-begin", "plan": plan.plan_id})  # before the first undo: a crash now leaves a journal the store will not start on
        tried = {str(r["op"]) for r in lines if r.get("t") == "intent" and "op" in r}
        old_of = {str(r["op"]): r.get("old") for r in lines if r.get("t") == "intent" and r.get("old") is not None}
        for op in reversed(plan.ops):
            if op.id in tried:
                recorded = old_of.get(op.id)
                undo_step(root, op, recorded if isinstance(recorded, dict) else {}, result.problems)
        bring_back_late_chats(root, plan, result.problems)
        remove_made_folders(root, plan, result.problems)
        Journal(record / JOURNAL).write({"t": "rolledback", "problems": len(result.problems)})
        (record / JOURNAL).rename(record / f"journal.rolledback-{len(list(record.glob('journal.rolledback-*'))) + 1}.jsonl")
        write_whole(record / "report.md", f"# Workspaces migration: rolled back\n\nPlan id: `{plan.plan_id}`. Problems: {len(result.problems)}\n" + "".join(f"- {p}\n" for p in result.problems))
        result.ok = not result.problems
        return result
    finally:
        lock.release()


def abandon(root: Path) -> str:
    """Give up a half-done apply or rollback whose plan cannot be read: the journal is set aside (never deleted), the backup `chats.db.before-<id>`
    and every file stay where they are, and the store can start again. What is moved is NOT put back: that is what `--rollback` does while the plan is there."""
    refuse_real_folder(root)
    try:
        lock = acquire_lock(root)
    except AlreadyRunning as error:
        raise Refused(f"a Margin store is running with this data folder: stop it first. ({error})") from None
    try:
        record = record_dir(root)
        if not migration_half_done(root):
            raise Refused("there is no half-done migration to abandon")
        taken = len(list(record.glob("journal.abandoned-*"))) + 1
        target = record / f"journal.abandoned-{taken}.jsonl"
        (record / JOURNAL).rename(target)
        backups = sorted(p.name for p in record.glob("chats.db.before-*"))
        return f"abandoned: the journal is now {rel_to(root, target)}; the backup{'s' if len(backups) != 1 else ''} {', '.join(backups) or '(none)'} and every moved folder stay as they are (nothing was moved back)"
    finally:
        lock.release()


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="chatstore.workspaces_migrate", description="Move the data folder into workspaces (dry run unless told).")
    parser.add_argument("--data-dir", required=True, help="the data folder (there is no default: say it)")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true", help="do the move (needs --confirm, or finishes an interrupted one)")
    mode.add_argument("--rollback", action="store_true", help="put everything back")
    mode.add_argument("--remove-legacy", action="store_true", help="the cleanup (9.6): remove the old folders; needs --backup, --confirm <plan id> and the in-app confirmation; add --dry-run to only list")
    mode.add_argument("--abandon", action="store_true", help="give up a half-done apply/rollback whose plan file is lost: sets the journal aside, moves nothing")
    parser.add_argument("--confirm", default=None, help="the plan id the dry run printed")
    parser.add_argument("--backup", default=None, help="with --remove-legacy: a full tar/zip archive of the data folder, made with the store stopped, outside the data folder")
    parser.add_argument("--dry-run", action="store_true", help="with --remove-legacy: list what would be removed and why it would be refused; change nothing")
    parser.add_argument("--folder", action="append", default=[], help="a folder the old folder notes may belong to (repeatable)")
    args = parser.parse_args(argv)
    if args.dry_run and not args.remove_legacy:
        print("refused: --dry-run only goes with --remove-legacy (a plain run is already a dry run; --apply and --rollback have none)", file=sys.stderr)
        return 2
    root, extra = Path(args.data_dir).expanduser(), [Path(f).expanduser() for f in args.folder]
    try:
        if args.abandon:
            print(abandon(root))
            return 0
        if args.remove_legacy:
            from .workspaces_legacy import describe, remove_legacy  # the cleanup imports this module, so it is loaded only when asked for

            cleaned = remove_legacy(root, args.confirm, Path(args.backup).expanduser() if args.backup else None, dry_run=args.dry_run)
            print(describe(cleaned))
            return 0
        if args.rollback:
            undone = rollback(root)
            print("rolled back" + ("" if undone.ok else f", with {len(undone.problems)} problem(s): " + "; ".join(undone.problems)))
            return 0 if undone.ok else 1
        if args.apply:
            result = apply(root, args.confirm, extra)
            print(f"{'finished' if result.resumed else 'applied'}: {result.verified_files} files checked at their new places, {len(result.missing)} missing, "
                  f"{len(result.conflicts)} conflict(s), {len(result.problems)} problem(s)")
            for line in result.conflicts + result.problems + result.missing:
                print(f"  {line}")
            print(f"report: {record_dir(root) / 'report.md'}")
            return 0 if result.ok else 1
        plan = dry_run(root, extra)
    except Refused as error:
        print(f"refused: {error}", file=sys.stderr)
        return 2
    print(f"dry run (nothing was changed). Plan id: {plan.plan_id}")
    print(f"  {len(plan.workspaces)} workspaces, {len(plan.assign)} conversations placed, {len(plan.ops)} steps, {len(plan.conflicts)} conflict(s), {len(plan.legacy)} item(s) left for the cleanup")
    print(f"  read {record_dir(root) / 'report.md'} first. To apply: --apply --confirm {plan.plan_id}  (stop the store first; --rollback undoes it)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
