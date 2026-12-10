"""`--remove-legacy` (docs/plans/workspaces.md 9.6, slice W7): take away the old folders the migration left behind, and nothing else.

It removes ONLY what 9.6 lists, in this order (each step is an intent line, the action, then a done line, in migrations/workspaces-v1/legacy.jsonl):
  links      the compatibility links the migration made (chats/<chat>, notebooks/<chat>, episodes/<chat>) and any link in schedule/runs/
  sweep      notebooks/, episodes/, the old chats/ and the leftover folders the plan listed under workspaces/: ONLY links and empty folders go;
             a folder that still holds a file is kept and named. (notebooks/search.sqlite and episodes/search.sqlite, the old indexes, go first.)
  memory     memory/: its links (never followed), the top-level MOVED.txt, and any file byte-equal to the same file in me/. Anything else stays and is named.
  files      schedule-backups/ and MIGRATED (the global workspace.json is NOT removed: the store and the desktop app still read and write it)
  approver   schedule/approver.json.bak-pre-margin-key, but only when every approved job still verifies against the current key
  moves      outputs/ and claude-run/ into cache/ (the old folder goes only when every file in it is also in cache/, as a different file with the same bytes), top-level *.log files into logs/
  settings   every LlamaUi.* key in prefs.json whose Margin.* twin holds the same value (a different one stays)
Nothing is ever followed through a link, and every other path is left alone. `~/.llama-ui-lab` is not touched.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path

from . import sourcelog
from .chatdirs import ChatDirs
from .instance import AlreadyRunning, acquire_lock
from .workspaces import write_whole
from .workspaces_legacy_checks import LEGACY_JOURNAL, applied_clean, check_confirmation, lacking_in, open_backup, refuse_if_lacking
from .workspaces_legacy_steps import (
    LegacyResult,
    drop_links,
    drop_old_settings,
    move_logs,
    move_pool,
    remove_approver_backup,
    remove_files,
    sweep_memory,
    sweep_old_folders,
)
from .workspaces_migrate import Journal, Refused, SimulatedCrash, read_journal, record_dir, refuse_real_folder
from .workspaces_plan import Plan

def steps(root: Path, plan: Plan) -> list[tuple[str, Callable[[LegacyResult, bool], None]]]:
    return [("links", lambda out, dry: drop_links(root, plan, out, dry)), ("sweep", lambda out, dry: sweep_old_folders(root, plan, out, dry)),
            ("memory", lambda out, dry: sweep_memory(root, out, dry)), ("files", lambda out, dry: remove_files(root, out, dry)),
            ("approver", lambda out, dry: remove_approver_backup(root, out, dry)),
            ("outputs", lambda out, dry: move_pool(root, "outputs", out, dry)), ("claude-run", lambda out, dry: move_pool(root, "claude-run", out, dry)),
            ("logs", lambda out, dry: move_logs(root, out, dry)), ("settings", lambda out, dry: drop_old_settings(root, out, dry))]


def interrupted(root: Path, plan_id: str, backup: Path, identity: dict[str, object]) -> bool:
    """The journal's LAST begin has no finish after it, and it names this plan and this very archive: a run that was killed, now being finished.
    Anything else (no earlier run, a finished one, another or a replaced archive) is a fresh run and checks the whole folder."""
    last = None
    for record in read_journal(record_dir(root) / LEGACY_JOURNAL):
        if record.get("t") == "begin":
            last = record
        elif record.get("t") == "finish":
            last = None
    return last is not None and last.get("plan") == plan_id and last.get("backup") == os.path.realpath(backup) and last.get("size") == identity.get("size") and last.get("sha256") == identity.get("sha256")


def touched(root: Path, plan: Plan) -> list[str]:
    """Every path the remaining steps would remove or move (what must be in the archive before they run)."""
    seen = LegacyResult()
    for _name, step in steps(root, plan):
        step(seen, True)
    named = [r.rstrip("/") for r in seen.removed if not r.startswith("prefs.json:")] + [m.split(" -> ")[0].rstrip("/") for m in seen.moved]
    return sorted(set(named))


def report_section(result: LegacyResult) -> str:
    lines = ["## Legacy removal", "", f"- removed: {len(result.removed)}, moved: {len(result.moved)}, kept: {len(result.kept)}", ""]
    return "\n".join(lines + [f"- removed `{p}`" for p in result.removed] + [f"- moved `{m}`" for m in result.moved] + [f"- kept `{k}`" for k in result.kept]) + "\n"


def write_report(root: Path, result: LegacyResult) -> None:
    path = record_dir(root) / "report.md"
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        text = ""
    write_whole(path, text.split("## Legacy removal")[0].rstrip("\n") + "\n\n" + report_section(result))


def remove_legacy(root: Path, confirm: str | None, backup: Path | None, dry_run: bool = False, crash_after_line: int | None = None, crash_after_action: int | None = None) -> LegacyResult:
    """Remove the old folders (or, with `dry_run`, list what would go and why a real run would refuse). Raises Refused, changing nothing, unless every condition holds."""
    refuse_real_folder(root)
    if dry_run:
        return dry_listing(root, confirm, backup)
    try:
        lock = acquire_lock(root)
    except AlreadyRunning as error:
        raise Refused(f"a Margin store is running with this data folder: stop it first. ({error})") from None
    try:
        plan = applied_clean(root, confirm)
        if not touched(root, plan) and not any(_probe(step) for _name, step in steps(root, plan)):
            return LegacyResult()  # nothing is left: nothing to protect
        archive = open_backup(root, backup)
        if backup is None:
            raise Refused("a backup is required (--backup <file>). Nothing was removed")
        if interrupted(root, plan.plan_id, backup, archive.identity):
            refuse_if_lacking(lacking_in(root, archive.held, touched(root, plan)))  # an earlier run was killed: what is left to delete must still be in the archive
        else:
            refuse_if_lacking(lacking_in(root, archive.held))
        check_confirmation(root, plan, backup, archive.identity)
        return run_steps(root, plan, backup, archive.identity, crash_after_line, crash_after_action)
    finally:
        lock.release()


def run_steps(root: Path, plan: Plan, backup: Path, identity: dict[str, object], crash_line: int | None, crash_action: int | None) -> LegacyResult:
    result = LegacyResult()
    if all(not _probe(step) for _name, step in steps(root, plan)):
        return result  # a second run, or nothing was ever left
    journal = Journal(record_dir(root) / LEGACY_JOURNAL, crash_line)
    journal.lines = len(read_journal(journal.path))
    journal.write({"t": "begin", "plan": plan.plan_id, "backup": os.path.realpath(backup), **identity})
    sourcelog.configure(ChatDirs.at(root).logs)
    actions = 0
    try:
        for name, step in steps(root, plan):
            journal.write({"t": "intent", "op": name})
            part = LegacyResult()
            step(part, False)
            actions += 1
            if crash_action is not None and actions == crash_action:
                raise SimulatedCrash(f"crash after action {actions}")
            journal.write({"t": "done", "op": name, "removed": len(part.removed), "moved": len(part.moved), "kept": len(part.kept)})
            for path in part.removed:
                sourcelog.write("workspaces", "legacy-removed", path=path)
            result.removed += part.removed
            result.moved += part.moved
            result.kept += part.kept
        journal.write({"t": "finish", "removed": len(result.removed), "moved": len(result.moved), "kept": len(result.kept)})
    finally:
        sourcelog.configure(None)
    result.journal_lines = journal.lines
    write_report(root, result)
    return result


def _probe(step: Callable[[LegacyResult, bool], None]) -> bool:
    """Would this step do anything? (a dry look)"""
    seen = LegacyResult()
    step(seen, True)
    return not seen.nothing_to_do


def dry_listing(root: Path, confirm: str | None, backup: Path | None) -> LegacyResult:
    """What a real run would remove, changing nothing; plus each reason it would refuse today."""
    result = LegacyResult(dry_run=True)
    plan: Plan | None = None
    try:
        plan = applied_clean(root, confirm)
    except Refused as error:
        result.refusals.append(str(error))
    try:
        archive = open_backup(root, backup)
        refuse_if_lacking(lacking_in(root, archive.held))
        if plan is not None and backup is not None:
            check_confirmation(root, plan, backup, archive.identity)
    except Refused as error:
        result.refusals.append(str(error))
    try:
        lock = acquire_lock(root)
        lock.release()
    except AlreadyRunning:
        result.refusals.append("a Margin store is running with this data folder: stop it first")
    if plan is None:
        return result
    for _name, step in steps(root, plan):
        step(result, True)
    return result


def describe(result: LegacyResult) -> str:
    """Plain words for the command line."""
    head = "dry run: nothing was changed. A real run would" if result.dry_run else "done:"
    lines = [f"{head} remove {len(result.removed)} item(s), move {len(result.moved)}, and leave {len(result.kept)} where they are."]
    lines += [f"  remove  {p}" for p in result.removed] + [f"  move    {m}" for m in result.moved] + [f"  keep    {k}" for k in result.kept]
    lines += [f"  would refuse today: {r}" for r in result.refusals]
    if not result.dry_run and result.nothing_to_do:
        lines.append("nothing was left to remove.")
    return "\n".join(lines)

