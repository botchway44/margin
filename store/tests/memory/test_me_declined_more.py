"""Tests for me_declined.py: DeclinedLines class behaviours not covered by existing tests."""

import json
import time
from pathlib import Path
from typing import Callable

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.me_declined import DeclinedLines
from chatstore.limits import CONSOLIDATE_DECLINE_DAYS


class FakeDeclinedLines(DeclinedLines):
    """Concrete implementation for testing."""

    def __init__(self, dirs: ChatDirs, clock: Callable[[], float] = time.time) -> None:
        self.dirs = dirs
        self.clock = clock


def test_decline_and_declined_basic(tmp_path: Path) -> None:
    """Test basic decline and retrieval of declined lines."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    declined.decline("test line", "kept")
    result = declined.declined()
    
    assert result == {("test", "line")}


def test_decline_empty_text(tmp_path: Path) -> None:
    """Test that declining empty text does nothing."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    declined.decline("", "kept")
    result = declined.declined()
    
    assert result == set()


def test_decline_whitespace_only(tmp_path: Path) -> None:
    """Test that declining whitespace-only text does nothing."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    declined.decline("   \t\n  ", "kept")
    result = declined.declined()
    
    assert result == set()


def test_declined_missing_file(tmp_path: Path) -> None:
    """Test that declined() returns empty set when file doesn't exist."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    result = declined.declined()
    
    assert result == set()


def test_declined_corrupted_file(tmp_path: Path) -> None:
    """Test that declined() returns empty set when file is corrupted."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    # Create a corrupted file
    declined_folder = dirs.me_history() / "consolidate"
    declined_folder.mkdir(parents=True, exist_ok=True)
    declined_file = declined_folder / "declined.json"
    declined_file.write_text("not valid json", encoding="utf-8")
    
    result = declined.declined()
    
    assert result == set()


def test_declined_invalid_json_structure(tmp_path: Path) -> None:
    """Test that declined() handles invalid JSON structure gracefully."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    # Create a file with invalid structure (not a list)
    declined_folder = dirs.me_history() / "consolidate"
    declined_folder.mkdir(parents=True, exist_ok=True)
    declined_file = declined_folder / "declined.json"
    declined_file.write_text('{"not": "a list"}', encoding="utf-8")
    
    result = declined.declined()
    
    assert result == set()


def test_declined_malformed_entries(tmp_path: Path) -> None:
    """Test that declined() skips malformed entries."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    # Create a file with mixed valid and invalid entries
    declined_folder = dirs.me_history() / "consolidate"
    declined_folder.mkdir(parents=True, exist_ok=True)
    declined_file = declined_folder / "declined.json"
    data = [
        {"words": "valid line", "why": "kept", "at": time.time()},
        {"not": "valid"},  # missing 'words'
        "not a dict",  # not a dict
        {"words": 123, "why": "kept"},  # words not a string
    ]
    declined_file.write_text(json.dumps(data), encoding="utf-8")
    
    result = declined.declined()
    
    assert result == {("valid", "line")}


def test_decline_multiple_lines(tmp_path: Path) -> None:
    """Test declining multiple lines."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    declined.decline("first line", "kept")
    declined.decline("second line", "kept")
    
    result = declined.declined()
    
    assert result == {("first", "line"), ("second", "line")}


def test_decline_duplicate_line(tmp_path: Path) -> None:
    """Test that declining the same line twice doesn't duplicate it."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    declined.decline("test line", "kept")
    declined.decline("test line", "kept")
    
    result = declined.declined()
    
    assert result == {("test", "line")}


def test_declined_time_based_expiry(tmp_path: Path) -> None:
    """Test that declined lines expire after CONSOLIDATE_DECLINE_DAYS."""
    current_time = time.time()
    dirs = ChatDirs.at(tmp_path)
    
    # Create a clock that can be controlled
    def controlled_clock() -> float:
        return current_time
    
    declined = FakeDeclinedLines(dirs, controlled_clock)
    
    # Decline a line now
    declined.decline("test line", "removed")
    
    # Should be declined now
    result = declined.declined()
    assert result == {("test", "line")}
    
    # Move time forward past the expiry
    current_time += CONSOLIDATE_DECLINE_DAYS * 86400 + 1
    
    # Should no longer be declined
    result = declined.declined()
    assert result == set()


def test_declined_kept_never_expires(tmp_path: Path) -> None:
    """Test that lines declined with 'kept' never expire."""
    current_time = time.time()
    dirs = ChatDirs.at(tmp_path)
    
    def controlled_clock() -> float:
        return current_time
    
    declined = FakeDeclinedLines(dirs, controlled_clock)
    
    # Decline a line with 'kept'
    declined.decline("test line", "kept")
    
    # Should be declined now
    result = declined.declined()
    assert result == {("test", "line")}
    
    # Move time forward far into the future
    current_time += 365 * 86400  # 1 year
    
    # Should still be declined
    result = declined.declined()
    assert result == {("test", "line")}


def test_ever_declined_includes_all(tmp_path: Path) -> None:
    """Test that ever_declined() includes all lines regardless of age."""
    current_time = time.time()
    dirs = ChatDirs.at(tmp_path)
    
    def controlled_clock() -> float:
        return current_time
    
    declined = FakeDeclinedLines(dirs, controlled_clock)
    
    # Decline some lines
    declined.decline("old line", "removed")
    current_time += CONSOLIDATE_DECLINE_DAYS * 86400 + 1  # Move past expiry
    declined.decline("new line", "removed")
    
    # Both should be in ever_declined
    result = declined.ever_declined()
    
    assert result == {("old", "line"), ("new", "line")}


def test_ever_declined_missing_file(tmp_path: Path) -> None:
    """Test that ever_declined() returns empty set when file doesn't exist."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    result = declined.ever_declined()
    
    assert result == set()


def test_decline_preserves_order_kept_first(tmp_path: Path) -> None:
    """Test that 'kept' entries are preserved at the beginning of the list."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    # Add some entries
    declined.decline("line1", "removed")
    declined.decline("line2", "kept")
    declined.decline("line3", "removed")
    
    # Read the file directly to check order
    declined_file = dirs.me_history() / "consolidate" / "declined.json"
    data = json.loads(declined_file.read_text(encoding="utf-8"))
    
    # The 'kept' entry should be first
    kept_entries = [d for d in data if d.get("why") == "kept"]
    assert len(kept_entries) == 1
    assert data.index(kept_entries[0]) == 0


def test_decline_limit_500_entries(tmp_path: Path) -> None:
    """Test that only the last 500 non-kept entries are kept."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    # Add more than 500 entries
    for i in range(600):
        declined.decline(f"line {i}", "removed")
    
    # Read the file directly
    declined_file = dirs.me_history() / "consolidate" / "declined.json"
    data = json.loads(declined_file.read_text(encoding="utf-8"))
    
    # Should have at most 500 non-kept entries
    non_kept = [d for d in data if d.get("why") != "kept"]
    assert len(non_kept) <= 500


def test_decline_mixed_kept_and_removed(tmp_path: Path) -> None:
    """Test declining with mixed 'kept' and 'removed' reasons."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    declined.decline("kept line", "kept")
    declined.decline("removed line", "removed")
    
    result = declined.declined()
    
    # Both should be in declined (removed line is recent)
    assert result == {("kept", "line"), ("removed", "line")}


def test_decline_special_characters(tmp_path: Path) -> None:
    """Test declining lines with special characters."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    declined.decline("line with spaces", "kept")
    declined.decline("line-with-dashes", "kept")
    declined.decline("line_with_underscores", "kept")
    declined.decline("line.with.dots", "kept")
    
    result = declined.declined()
    
    assert len(result) == 4


def test_declined_at_field_missing(tmp_path: Path) -> None:
    """Test that entries without 'at' field are handled."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    # Create a file with entry missing 'at' field
    declined_folder = dirs.me_history() / "consolidate"
    declined_folder.mkdir(parents=True, exist_ok=True)
    declined_file = declined_folder / "declined.json"
    data = [
        {"words": "test line", "why": "removed"},  # no 'at' field
    ]
    declined_file.write_text(json.dumps(data), encoding="utf-8")
    
    result = declined.declined()
    
    # Should be treated as very old (at=0)
    assert result == set()


def test_declined_at_field_null(tmp_path: Path) -> None:
    """Test that entries with null 'at' field are handled."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    # Create a file with entry with null 'at' field
    declined_folder = dirs.me_history() / "consolidate"
    declined_folder.mkdir(parents=True, exist_ok=True)
    declined_file = declined_folder / "declined.json"
    data = [
        {"words": "test line", "why": "removed", "at": None},
    ]
    declined_file.write_text(json.dumps(data), encoding="utf-8")
    
    result = declined.declined()
    
    # Should be treated as very old (at=0)
    assert result == set()


def test_decline_why_field_variations(tmp_path: Path) -> None:
    """Test that different 'why' values are handled correctly."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    declined.decline("line1", "kept")
    declined.decline("line2", "removed")
    declined.decline("line3", "other")
    
    result = declined.declined()
    
    # 'kept' is always included, 'removed' and 'other' are included if recent
    assert ("line1",) in result
    assert ("line2",) in result
    assert ("line3",) in result


def test_folder_property(tmp_path: Path) -> None:
    """Test that folder property returns correct path."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    folder = declined.folder
    
    assert folder == dirs.me_history() / "consolidate"


def test_declined_file_property(tmp_path: Path) -> None:
    """Test that declined_file property returns correct path."""
    dirs = ChatDirs.at(tmp_path)
    declined = FakeDeclinedLines(dirs)
    
    declined_file = declined.declined_file
    
    assert declined_file == dirs.me_history() / "consolidate" / "declined.json"