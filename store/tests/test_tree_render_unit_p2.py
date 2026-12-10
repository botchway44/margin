import time
from chatstore.tree_render import when, _facts_block


def test_when_normal_same_day():
    # Two timestamps on the same calendar day (ms)
    base = time.mktime(time.strptime("2024-03-15 10:00:00", "%Y-%m-%d %H:%M:%S"))
    start = int(base * 1000)
    stop = int((base + 3600) * 1000)  # +1 hour, same day
    result = when(start, stop)
    assert "Fri" in result
    assert "15" in result
    assert "Mar" in result
    assert "10:00" in result
    assert "11:00" in result
    assert " to " in result


def test_when_zero_start_returns_empty():
    assert when(0, 0) == ""
    assert when(-1, 100) == ""


def test_when_stop_before_start_returns_only_first():
    base = time.mktime(time.strptime("2024-06-01 14:30:00", "%Y-%m-%d %H:%M:%S"))
    start = int(base * 1000)
    stop = int((base - 3600) * 1000)  # stop < start
    result = when(start, stop)
    assert "Sat" in result
    assert "14:30" in result
    assert " to " not in result


def test_when_different_days():
    base = time.mktime(time.strptime("2024-01-10 08:00:00", "%Y-%m-%d %H:%M:%S"))
    start = int(base * 1000)
    stop = int((base + 86400) * 1000)  # next day
    result = when(start, stop)
    assert "10" in result
    assert "11" in result
    assert " to " in result
    # Should contain two different day numbers
    assert result.count("Jan") == 2


def test_facts_block_normal():
    facts = [
        {"kind": "decision", "text": "Use Python 3.12", "src": "user", "quote": "Let's go with 3.12"},
        {"kind": "fact", "text": "Budget is 500", "src": "assistant", "quote": "The budget is 500"},
    ]
    result = _facts_block(facts)
    assert len(result) == 4
    assert result[0] == '1. [decision] Use Python 3.12'
    assert result[1] == '   Said (user): "Let\'s go with 3.12"'
    assert result[2] == '2. [fact] Budget is 500'
    assert result[3] == '   Said (assistant): "The budget is 500"'


def test_facts_block_empty_and_limit():
    assert _facts_block([]) == []
    facts = [
        {"kind": "a", "text": "one", "src": "s1", "quote": "q1"},
        {"kind": "b", "text": "two", "src": "s2", "quote": "q2"},
        {"kind": "c", "text": "three", "src": "s3", "quote": "q3"},
    ]
    result = _facts_block(facts, limit=2)
    assert len(result) == 4
    assert "1." in result[0]
    assert "2." in result[2]
    assert "three" not in result[3]
