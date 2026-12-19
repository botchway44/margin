import pytest
from chatstore.ledger_digest import short_args, exit_code


class TestShortArgs:
    def test_picks_key_args_in_order(self):
        args = {"path": "/foo/bar.py", "command": "ls -la", "other": "ignored"}
        result = short_args(args)
        assert result == "/foo/bar.py ls -la"

    def test_falls_back_to_first_string_value(self):
        args = {"unknown_key": "some_value", "another": "x"}
        result = short_args(args)
        assert result == "some_value"

    def test_empty_dict_returns_empty_string(self):
        assert short_args({}) == ""

    def test_clips_at_80_characters(self):
        args = {"path": "a" * 100}
        result = short_args(args)
        assert len(result) <= 80
        assert result.endswith("…")


class TestExitCode:
    def test_extracts_last_exit_code(self):
        text = "exit code 1\nexit code 0"
        assert exit_code(text) == 0

    def test_returns_none_when_no_code_present(self):
        assert exit_code("all good, no exit code here") is None

    def test_handles_negative_code(self):
        text = "returned -1"
        assert exit_code(text) == -1
