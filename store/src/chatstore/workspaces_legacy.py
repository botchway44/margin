"""`--remove-legacy` (docs/plans/workspaces.md 9.6, slice W7): take away the old folders the migration left behind, and nothing else.

It removes ONLY what 9.6 lists, in this order (each step is an intent line, the action, then a done line, in migrations/workspaces-v1/legacy.jsonl):
  links      the compatibility links the migration made (chats/<chat>, notebooks/<chat>, episodes/<chat>) and any link in schedule/runs/
  sweep      notebooks/, episodes/, the old chats/ and the leftover folders the plan listed under workspaces/: ONLY links and empty folders go;
             a folder that still holds a file is kept and named. (notebooks/search.sqlite and episodes/search.sqlite, the old indexes, go first.)
  memory     memory/: its links (never followed), MOVED.txt, and any file byte-equal to the same file in me/. Anything else stays and is named.
  files      schedule-backups/, the global workspace.json, MIGRATED
  approver   schedule/approver.json.bak-pre-margin-key, but only when every approved job still verifies against the current key
  moves      outputs/ and claude-run/ into cache/ (the old folder goes only when it is gone or byte-equal in cache/), top-level *.log files into logs/
  settings   every LlamaUi.* key in prefs.json whose Margin.* twin exists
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
from .workspaces_legacy_checks import LEGACY_JOURNAL, applied_clean, check_backup, check_confirmation, file_id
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


def already_checked(root: Path, plan_id: str, backup: Path) -> bool:
    """An earlier run of this removal passed the full backup check (the folder differs from the backup now, by design)."""
    begun = [r for r in read_journal(record_dir(root) / LEGACY_JOURNAL) if r.get("t") == "begin"]
    identity = file_id(backup) if backup.is_file() else {}
    return any(r.get("plan") == plan_id and r.get("backup") == os.path.realpath(backup) and r.get("size") == identity.get("size") and r.get("sha256") == identity.get("sha256") for r in begun)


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
        check_backup(root, backup, full=backup is None or not already_checked(root, plan.plan_id, backup))
        if backup is None:
            raise Refused("a backup is required (--backup <file>). Nothing was removed")
        check_confirmation(root, plan, backup)
        return run_steps(root, plan, backup, crash_after_line, crash_after_action)
    finally:
        lock.release()


def run_steps(root: Path, plan: Plan, backup: Path, crash_line: int | None, crash_action: int | None) -> LegacyResult:
    result = LegacyResult()
    if all(not _probe(step) for _name, step in steps(root, plan)):
        return result  # a second run, or nothing was ever left
    journal = Journal(record_dir(root) / LEGACY_JOURNAL, crash_line)
    journal.lines = len(read_journal(journal.path))
    journal.write({"t": "begin", "plan": plan.plan_id, "backup": os.path.realpath(backup), **file_id(backup)})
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
    for check in (lambda: check_backup(root, backup, full=True), lambda: plan is not None and backup is not None and check_confirmation(root, plan, backup)):
        try:
            check()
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

