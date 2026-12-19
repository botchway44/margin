"""Tests for workspace rules.md and progress.md in job prompt blocks (W6, Q6).

When a scheduled job runs, it is told the rules.md and progress.md of the PROJECT (workspace) its parent chat is in,
before the chat's own and the job's own.
"""

from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.jobfolders import JobFolders


def test_job_in_workspace_gets_workspace_files_before_chat_and_job(tmp_path: Path) -> None:
    """A job whose parent chat is in workspace A gets A's rules.md and progress.md text in prompt_block,
    in the order workspace, chat, job."""
    dirs = ChatDirs.at(tmp_path)
    folders = JobFolders(dirs)
    
    # Set up workspace A with rules.md and progress.md
    ws_a = dirs.workspace("ws-a")
    ws_a.mkdir(parents=True)
    (ws_a / "rules.md").write_text("Workspace A rules")
    (ws_a / "progress.md").write_text("Workspace A progress")
    
    # Set up chat in workspace A with its own rules.md and progress.md
    chat_dir = dirs.chats / "chat-1"
    chat_dir.mkdir(parents=True)
    (chat_dir / "rules.md").write_text("Chat rules")
    (chat_dir / "progress.md").write_text("Chat progress")
    
    # Set up job folder with its own rules.md and progress.md
    job_dir = chat_dir / "jobs" / "j-12345678"
    job_dir.mkdir(parents=True)
    (job_dir / "rules.md").write_text("Job rules")
    (job_dir / "progress.md").write_text("Job progress")
    
    # Bind workspace lookup
    dirs.bind_workspaces(lambda conv: "ws-a" if conv == "chat-1" else None)
    
    job = {"id": "j-12345678", "parent": "chat-1"}
    block = folders.prompt_block(job)
    
    # Check that workspace files appear first, then chat, then job
    assert "Workspace A rules" in block
    assert "Workspace A progress" in block
    assert "Chat rules" in block
    assert "Chat progress" in block
    assert "Job rules" in block
    assert "Job progress" in block
    
    # Check order: workspace before chat before job
    ws_rules_pos = block.find("Workspace A rules")
    ws_progress_pos = block.find("Workspace A progress")
    chat_rules_pos = block.find("Chat rules")
    chat_progress_pos = block.find("Chat progress")
    job_rules_pos = block.find("Job rules")
    job_progress_pos = block.find("Job progress")
    
    assert ws_rules_pos < chat_rules_pos < job_rules_pos
    assert ws_progress_pos < chat_progress_pos < job_progress_pos


def test_other_workspace_files_never_appear(tmp_path: Path) -> None:
    """Workspace B's files (a different workspace, also present) never appear."""
    dirs = ChatDirs.at(tmp_path)
    folders = JobFolders(dirs)
    
    # Set up workspace A with rules.md and progress.md
    ws_a = dirs.workspace("ws-a")
    ws_a.mkdir(parents=True)
    (ws_a / "rules.md").write_text("Workspace A rules")
    (ws_a / "progress.md").write_text("Workspace A progress")
    
    # Set up workspace B with different rules.md and progress.md
    ws_b = dirs.workspace("ws-b")
    ws_b.mkdir(parents=True)
    (ws_b / "rules.md").write_text("Workspace B rules")
    (ws_b / "progress.md").write_text("Workspace B progress")
    
    # Set up chat in workspace A
    chat_dir = dirs.chats / "chat-1"
    chat_dir.mkdir(parents=True)
    
    # Bind workspace lookup
    dirs.bind_workspaces(lambda conv: "ws-a" if conv == "chat-1" else None)
    
    job = {"id": "j-12345678", "parent": "chat-1"}
    block = folders.prompt_block(job)
    
    # Workspace A files should appear
    assert "Workspace A rules" in block
    assert "Workspace A progress" in block
    
    # Workspace B files should NOT appear
    assert "Workspace B rules" not in block
    assert "Workspace B progress" not in block


def test_job_with_no_parent_gets_no_workspace_files(tmp_path: Path) -> None:
    """A job with no parent gets none of the workspace files."""
    dirs = ChatDirs.at(tmp_path)
    folders = JobFolders(dirs)
    
    # Set up workspace with rules.md and progress.md
    ws = dirs.workspace("ws-a")
    ws.mkdir(parents=True)
    (ws / "rules.md").write_text("Workspace rules")
    (ws / "progress.md").write_text("Workspace progress")
    
    # Set up job folder in me/jobs (no parent)
    job_dir = dirs.me / "jobs" / "j-12345678"
    job_dir.mkdir(parents=True)
    (job_dir / "rules.md").write_text("Job rules")
    (job_dir / "progress.md").write_text("Job progress")
    
    # Bind workspace lookup (though it shouldn't matter for a job with no parent)
    dirs.bind_workspaces(lambda conv: "ws-a")
    
    job = {"id": "j-12345678"}  # no parent
    block = folders.prompt_block(job)
    
    # Workspace files should NOT appear
    assert "Workspace rules" not in block
    assert "Workspace progress" not in block
    
    # Job files should appear
    assert "Job rules" in block
    assert "Job progress" in block


def test_parent_with_no_workspace_gets_no_workspace_files(tmp_path: Path) -> None:
    """A parent whose workspace_of is None gets none of the workspace files."""
    dirs = ChatDirs.at(tmp_path)
    folders = JobFolders(dirs)
    
    # Set up workspace with rules.md and progress.md
    ws = dirs.workspace("ws-a")
    ws.mkdir(parents=True)
    (ws / "rules.md").write_text("Workspace rules")
    (ws / "progress.md").write_text("Workspace progress")
    
    # Set up chat with its own rules.md and progress.md
    chat_dir = dirs.chats / "chat-1"
    chat_dir.mkdir(parents=True)
    (chat_dir / "rules.md").write_text("Chat rules")
    (chat_dir / "progress.md").write_text("Chat progress")
    
    # Set up job folder
    job_dir = chat_dir / "jobs" / "j-12345678"
    job_dir.mkdir(parents=True)
    (job_dir / "rules.md").write_text("Job rules")
    (job_dir / "progress.md").write_text("Job progress")
    
    # Bind workspace lookup to return None for this chat
    dirs.bind_workspaces(lambda conv: None)
    
    job = {"id": "j-12345678", "parent": "chat-1"}
    block = folders.prompt_block(job)
    
    # Workspace files should NOT appear
    assert "Workspace rules" not in block
    assert "Workspace progress" not in block
    
    # Chat and job files should appear
    assert "Chat rules" in block
    assert "Chat progress" in block
    assert "Job rules" in block
    assert "Job progress" in block


def test_workspace_rules_symlink_outside_data_folder_reads_as_nothing(tmp_path: Path) -> None:
    """A workspace rules.md that is a symlink to a file outside the data folder reads as nothing."""
    dirs = ChatDirs.at(tmp_path)
    folders = JobFolders(dirs)
    
    # Set up workspace with a symlink to outside
    ws = dirs.workspace("ws-a")
    ws.mkdir(parents=True)
    
    # Create a file outside the data folder
    outside_file = tmp_path / "outside.txt"
    outside_file.write_text("Outside content")
    
    # Create symlink in workspace pointing outside
    symlink_path = ws / "rules.md"
    symlink_path.symlink_to(outside_file)
    
    # Set up chat
    chat_dir = dirs.chats / "chat-1"
    chat_dir.mkdir(parents=True)
    
    # Bind workspace lookup
    dirs.bind_workspaces(lambda conv: "ws-a" if conv == "chat-1" else None)
    
    job = {"id": "j-12345678", "parent": "chat-1"}
    block = folders.prompt_block(job)
    
    # The symlinked content should NOT appear (read_note refuses symlinks outside data folder)
    assert "Outside content" not in block


def test_workspace_notes_md_and_notes_folder_never_appear(tmp_path: Path) -> None:
    """The workspace's notes.md and notes/ never appear even if present."""
    dirs = ChatDirs.at(tmp_path)
    folders = JobFolders(dirs)
    
    # Set up workspace with rules.md, progress.md, notes.md, and notes/ folder
    ws = dirs.workspace("ws-a")
    ws.mkdir(parents=True)
    (ws / "rules.md").write_text("Workspace rules")
    (ws / "progress.md").write_text("Workspace progress")
    (ws / "notes.md").write_text("Workspace notes - should not appear")
    
    notes_dir = ws / "notes"
    notes_dir.mkdir()
    (notes_dir / "note1.md").write_text("Note 1 - should not appear")
    
    # Set up chat
    chat_dir = dirs.chats / "chat-1"
    chat_dir.mkdir(parents=True)
    
    # Bind workspace lookup
    dirs.bind_workspaces(lambda conv: "ws-a" if conv == "chat-1" else None)
    
    job = {"id": "j-12345678", "parent": "chat-1"}
    block = folders.prompt_block(job)
    
    # Workspace rules and progress should appear
    assert "Workspace rules" in block
    assert "Workspace progress" in block
    
    # Notes should NOT appear
    assert "Workspace notes - should not appear" not in block
    assert "Note 1 - should not appear" not in block


def test_no_workspace_files_gives_same_result_as_chat_without_workspace(tmp_path: Path) -> None:
    """With no workspace files at all prompt_block is exactly what it was before (compare with a job in a chat without a workspace)."""
    dirs = ChatDirs.at(tmp_path)
    folders = JobFolders(dirs)
    
    # Set up chat without workspace
    chat_dir = dirs.chats / "chat-1"
    chat_dir.mkdir(parents=True)
    (chat_dir / "rules.md").write_text("Chat rules")
    (chat_dir / "progress.md").write_text("Chat progress")
    
    # Set up job folder
    job_dir = chat_dir / "jobs" / "j-12345678"
    job_dir.mkdir(parents=True)
    (job_dir / "rules.md").write_text("Job rules")
    (job_dir / "progress.md").write_text("Job progress")
    
    # Bind workspace lookup to return None
    dirs.bind_workspaces(lambda conv: None)
    
    job = {"id": "j-12345678", "parent": "chat-1"}
    block = folders.prompt_block(job)
    
    # Should only have chat and job files, no workspace files
    assert "Chat rules" in block
    assert "Chat progress" in block
    assert "Job rules" in block
    assert "Job progress" in block
    
    # Now set up a workspace but with no rules.md or progress.md
    ws = dirs.workspace("ws-a")
    ws.mkdir(parents=True)
    # No rules.md or progress.md in workspace
    
    # Rebind to use the workspace
    dirs.bind_workspaces(lambda conv: "ws-a" if conv == "chat-1" else None)
    
    block_with_empty_workspace = folders.prompt_block(job)
    
    # Should be exactly the same as before
    assert block == block_with_empty_workspace