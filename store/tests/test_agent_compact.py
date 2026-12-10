"""Tests for the compaction module."""

from chatstore.agent_compact import choose_cut, tokens


def test_tokens_estimates_length() -> None:
    messages: list[dict[str, object]] = [{"role": "user", "content": "a" * 100}]
    assert tokens(messages) == 33  # 100 chars + JSON overhead // 4


def test_choose_cut_respects_window_and_min_to_summarize() -> None:
    # Create a history with enough content to trigger a cut
    messages: list[dict[str, object]] = [{"role": "system", "content": "s"}]
    for i in range(10):
        messages.append({"role": "assistant", "content": "", "tool_calls": [{"id": str(i), "function": {"name": "read_file", "arguments": "{}"}}]})
        messages.append({"role": "tool", "tool_call_id": str(i), "content": "x" * 3000})

    # With a small window, should find a cut point
    cut = choose_cut(messages, 1, 10_000)
    assert cut is not None
    assert cut > 1

    # With a very large window, nothing to cut
    assert choose_cut(messages, 1, 1_000_000) is None