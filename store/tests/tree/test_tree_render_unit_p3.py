import pytest
from chatstore.tree_render import collapse, actions_block
from chatstore.ledger import LedgerEntry


def _entry(n: int, tool: str = "read_file", ok: bool = True, private: bool = False, args: str = "foo.txt") -> LedgerEntry:
    return {
        "n": n,
        "tool": tool,
        "ok": ok,
        "private": private,
        "args": args,
        "facts": [],
        "out": "",
        "digest": "",
    }


class TestCollapse:
    def test_normal_groups_repeated_tool_calls(self):
        entries = [
            _entry(1, tool="read_file", args="a.txt"),
            _entry(2, tool="read_file", args="b.txt"),
            _entry(3, tool="read_file", args="c.txt"),
        ]
        result = collapse(entries)
        assert len(result) == 1
        assert "3 read_file calls" in result[0]
        assert "a.txt" in result[0]
        assert "b.txt" in result[0]
        assert "c.txt" in result[0]

    def test_single_entry_not_collapsed(self):
        entries = [_entry(1, tool="write_file", args="out.py")]
        result = collapse(entries)
        assert len(result) == 1
        assert "1 write_file calls" not in result[0]

    def test_failed_and_private_entries_keep_own_lines(self):
        entries = [
            _entry(1, tool="read_file", ok=False, args="bad.txt"),
            _entry(2, tool="read_file", private=True, args="secret.txt"),
            _entry(3, tool="read_file", args="a.txt"),
            _entry(4, tool="read_file", args="b.txt"),
        ]
        result = collapse(entries)
        # The failed and private entries each get their own line; the two ok ones collapse
        assert len(result) == 3
        assert "3-4" in result[2]
        assert "2 read_file calls" in result[2]

    def test_empty_input(self):
        result = collapse([])
        assert result == []


class TestActionsBlock:
    def test_normal_within_budget(self):
        entries = [
            _entry(1, tool="read_file", args="a.txt"),
            _entry(2, tool="read_file", args="b.txt"),
        ]
        result = actions_block(entries, budget=500, ledger_name="ledger-01.md")
        assert len(result) == 2
        assert all("more steps" not in line for line in result)

    def test_empty_entries_returns_empty(self):
        result = actions_block([], budget=500, ledger_name="ledger-01.md")
        assert result == []

    def test_budget_exceeded_triggers_collapse_and_truncation(self):
        entries = [_entry(i, tool="read_file", args=f"file_{i}.txt") for i in range(1, 21)]
        result = actions_block(entries, budget=100, ledger_name="ledger-02.md")
        assert len(result) >= 1
        assert any("more steps" in line and "ledger-02.md" in line for line in result)
