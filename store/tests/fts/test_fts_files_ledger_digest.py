"""Tests for fts_files.FileIndex and ledger_digest functions."""

import pytest
from pathlib import Path
from chatstore.fts_files import FileIndex
from chatstore.ledger_digest import (
    short_args,
    exit_code,
    failed,
    digest_of,
    facts_of,
    _clip,
    parse_args,
)


class TestFileIndex:
    def test_stamp_returns_none_for_unknown_conv(self, tmp_path: Path) -> None:
        idx = FileIndex(tmp_path / "index.db")
        assert idx.stamp("no-such-conv") is None

    def test_put_sets_stamp_and_replaces_row(self, tmp_path: Path) -> None:
        idx = FileIndex(tmp_path / "index.db")
        idx.put("c1", "1", "hello", "world", stamp="2024-01-01T00:00:00Z")
        assert idx.stamp("c1") == "2024-01-01T00:00:00Z"

        idx.put("c1", "1", "updated", "text", stamp="2024-01-02T00:00:00Z")
        assert idx.stamp("c1") == "2024-01-02T00:00:00Z"

        db = idx._conn()
        rows = db.execute("SELECT COUNT(*) FROM part_rows WHERE conv=? AND key=?", ("c1", "1")).fetchone()
        assert rows[0] == 1

    def test_put_without_stamp_does_not_set_stamp(self, tmp_path: Path) -> None:
        idx = FileIndex(tmp_path / "index.db")
        idx.put("c2", "1", "mine", "other")
        assert idx.stamp("c2") is None

    def test_rebuild_replaces_all_rows_and_sets_stamp(self, tmp_path: Path) -> None:
        idx = FileIndex(tmp_path / "index.db")
        idx.put("c3", "1", "old-mine", "old-other", stamp="2024-01-01T00:00:00Z")
        idx.put("c3", "2", "old2-mine", "old2-other", stamp="2024-01-01T00:00:00Z")

        new_rows = {"1": ("new-mine", "new-other"), "3": ("three-mine", "three-other")}
        idx.rebuild("c3", new_rows, stamp="2024-02-01T00:00:00Z")

        assert idx.stamp("c3") == "2024-02-01T00:00:00Z"

        db = idx._conn()
        keys = sorted(r[0] for r in db.execute("SELECT key FROM part_rows WHERE conv=?", ("c3",)).fetchall())
        assert keys == ["1", "3"]

    def test_rebuild_with_empty_rows_clears_all(self, tmp_path: Path) -> None:
        idx = FileIndex(tmp_path / "index.db")
        idx.put("c4", "1", "a", "b", stamp="2024-01-01T00:00:00Z")
        idx.rebuild("c4", {}, stamp="2024-03-01T00:00:00Z")

        assert idx.stamp("c4") == "2024-03-01T00:00:00Z"
        db = idx._conn()
        count = db.execute("SELECT COUNT(*) FROM part_rows WHERE conv=?", ("c4",)).fetchone()[0]
        assert count == 0

    def test_stamp_after_rebuild_reflects_new_stamp(self, tmp_path: Path) -> None:
        idx = FileIndex(tmp_path / "index.db")
        idx.put("c5", "1", "x", "y", stamp="first")
        assert idx.stamp("c5") == "first"
        idx.rebuild("c5", {"1": ("a", "b")}, stamp="second")
        assert idx.stamp("c5") == "second"

    def test_search_basic(self, tmp_path: Path) -> None:
        idx = FileIndex(tmp_path / "index.db")
        idx.put("conv1", "1", "hello world", "some other text")
        idx.put("conv1", "2", "goodbye", "more text here")
        results = idx.search("hello", conv=None, limit=10)
        assert len(results) == 1
        assert results[0]["conv"] == "conv1"
        assert results[0]["key"] == "1"
        assert "score" in results[0]
        assert "snippet" in results[0]

    def test_search_filters_by_conv(self, tmp_path: Path) -> None:
        idx = FileIndex(tmp_path / "index.db")
        idx.put("conv1", "1", "python programming", "stuff")
        idx.put("conv2", "1", "python scripting", "other stuff")
        results = idx.search("python", conv="conv1", limit=10)
        assert len(results) == 1
        assert results[0]["conv"] == "conv1"

    def test_search_no_match_returns_empty(self, tmp_path: Path) -> None:
        idx = FileIndex(tmp_path / "index.db")
        idx.put("conv1", "1", "hello world", "text")
        results = idx.search("zzznonexistent", conv=None, limit=10)
        assert results == []

    def test_search_empty_index_returns_empty(self, tmp_path: Path) -> None:
        idx = FileIndex(tmp_path / "index.db")
        results = idx.search("anything", conv=None, limit=10)
        assert results == []

    def test_search_respects_limit(self, tmp_path: Path) -> None:
        idx = FileIndex(tmp_path / "index.db")
        for i in range(5):
            idx.put("conv1", str(i), f"common word {i}", "filler")
        results = idx.search("common", conv=None, limit=2)
        assert len(results) == 2

    def test_search_empty_text_returns_empty(self, tmp_path: Path) -> None:
        idx = FileIndex(tmp_path / "index.db")
        idx.put("conv1", "1", "hello", "world")
        results = idx.search("", conv=None, limit=10)
        assert results == []


class TestLedgerDigest:
    def test_clip_normal(self) -> None:
        assert _clip("hello world", 80) == "hello world"

    def test_clip_collapses_whitespace(self) -> None:
        assert _clip("  hello   world  ", 80) == "hello world"

    def test_clip_truncates_with_ellipsis(self) -> None:
        text = "a" * 100
        result = _clip(text, 10)
        assert len(result) <= 10
        assert result.endswith("…")
        assert result == "aaaaaaaaa…"

    def test_clip_edge_empty(self) -> None:
        assert _clip("", 5) == ""

    def test_parse_args_normal(self) -> None:
        assert parse_args('{"path": "/foo", "cmd": "ls"}') == {"path": "/foo", "cmd": "ls"}

    def test_parse_args_bad_input(self) -> None:
        assert parse_args("not json") == {}
        assert parse_args("") == {}
        assert parse_args("[1,2]") == {}

    def test_short_args_picks_key_args_in_order(self) -> None:
        args: dict[str, object] = {"path": "/foo/bar.py", "command": "ls -la", "other": "ignored"}
        result = short_args(args)
        assert result == "/foo/bar.py ls -la"

    def test_short_args_falls_back_to_first_string_value(self) -> None:
        args: dict[str, object] = {"unknown_key": "some_value", "another": "x"}
        result = short_args(args)
        assert result == "some_value"

    def test_short_args_empty_dict_returns_empty_string(self) -> None:
        args: dict[str, object] = {}
        assert short_args(args) == ""

    def test_short_args_clips_at_80_characters(self) -> None:
        args: dict[str, object] = {"path": "a" * 100}
        result = short_args(args)
        assert len(result) <= 80
        assert result.endswith("…")

    def test_exit_code_extracts_last_exit_code(self) -> None:
        text = "exit code 1\nexit code 0"
        assert exit_code(text) == 0

    def test_exit_code_returns_none_when_no_code_present(self) -> None:
        assert exit_code("all good, no exit code here") is None

    def test_exit_code_handles_negative_code(self) -> None:
        text = "returned -1"
        assert exit_code(text) == -1

    def test_failed_normal(self) -> None:
        assert failed("error: something went wrong") is True
        assert failed("Traceback (most recent call last):") is True
        assert failed("exit code 1") is True
        assert failed("all good, exit code 0") is False
        assert failed("just some normal output") is False

    def test_failed_edge_case(self) -> None:
        assert failed("") is False
        assert failed("returned 0") is False
        assert failed("returned 2") is True
        assert failed("failed to connect") is True
        assert failed("the test failed") is False

    def test_failed_bad_input(self) -> None:
        assert failed("   error: bad") is True
        assert failed("ERROR: bad") is True
        assert failed("FATAL crash") is True
        assert failed("permission denied") is True

    def test_digest_of_known_tool_read_file(self) -> None:
        args: dict[str, object] = {"path": "src/main.py"}
        text = "line one\nline two\nline three"
        result = digest_of("read_file", args, text)
        assert "src/main.py" in result
        assert "3 lines" in result

    def test_digest_of_unknown_tool_truncates(self) -> None:
        args: dict[str, object] = {"query": "hello"}
        text = "a" * 200
        result = digest_of("unknown_tool", args, text)
        assert len(result) <= 120

    def test_digest_of_write_file_bytes(self) -> None:
        args: dict[str, object] = {"path": "out.txt", "content": "hello"}
        text = ""
        result = digest_of("write_file", args, text)
        assert "out.txt" in result
        assert "5 bytes" in result

    def test_facts_of_finds_error_code(self) -> None:
        text = "Got HTTP 404 not found at https://example.com/page"
        result = facts_of(text)
        assert "404" in result or any("404" in f for f in result)
        assert any("https://example.com/page" in f for f in result)

    def test_facts_of_empty_text(self) -> None:
        result = facts_of("")
        assert result == []

    def test_facts_of_caps_at_five(self) -> None:
        text = "ERR-100 ERR-200 ERR-300 ERR-400 ERR-500 ERR-600 ERR-700"
        result = facts_of(text)
        assert len(result) <= 5

def test_facts_of_lists_a_repeated_fact_once() -> None:
    assert facts_of("HTTP 404 here and HTTP 404 there") == ["HTTP 404"]


def test_facts_of_cuts_the_sentence_punctuation_off_a_path() -> None:
    assert facts_of("it is in /var/log/app.log.") == ["/var/log/app.log"]


def test_search_puts_the_row_the_person_wrote_before_one_a_tool_wrote(tmp_path: Path) -> None:
    idx = FileIndex(tmp_path / "index.db")
    idx.put("c1", "tool", "unrelated", "turbine turbine turbine")
    idx.put("c1", "mine", "turbine", "unrelated")
    assert [row["key"] for row in idx.search("turbine", "c1", 5)] == ["mine", "tool"]
