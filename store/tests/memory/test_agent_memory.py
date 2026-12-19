"""The run memory: the notebook log, the episodes, the progress file, all inside the folder it is given."""

from pathlib import Path

import pytest

from chatstore.agent_memory import RunMemory


def three_messages() -> list[dict[str, object]]:
    return [
        {"role": "system", "content": "system prompt"},
        {"role": "user", "content": "do it"},
        {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "function": {"name": "get_info", "arguments": "{}"}}]},
        {"role": "tool", "tool_call_id": "c1", "content": "ran get_info"},
    ]


def test_sync_twice_the_same_messages_adds_three_lines_and_skips_system(tmp_path: Path) -> None:
    memory = RunMemory(tmp_path, "t")
    messages = three_messages()
    memory.sync(messages)
    memory.sync(messages)
    log = memory.dirs.notebook(memory.conv) / "log.jsonl"
    lines = [line for line in log.read_text(encoding="utf-8").splitlines() if line.strip()]
    assert len(lines) == 3
    assert all('"system"' not in line for line in lines)


def test_episode_writes_summary_and_transcript_and_numbers_up(tmp_path: Path) -> None:
    memory = RunMemory(tmp_path, "t")
    memory.episode(three_messages()[1:], "THE SUMMARY")
    folder = memory.dirs.episodes(memory.conv)
    assert "THE SUMMARY" in (folder / "episode-01.summary.md").read_text(encoding="utf-8")
    assert (folder / "episode-01.transcript.md").exists()
    memory.episode(three_messages()[1:], "SECOND")
    assert (folder / "episode-02.summary.md").exists()


def test_a_bad_name_raises_value_error(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        RunMemory(tmp_path, "bad name!")


def test_progress_is_written_and_resumed(tmp_path: Path) -> None:
    assert RunMemory(tmp_path, "fresh").resume_text() == ""
    memory = RunMemory(tmp_path, "t")
    memory.progress("DONE ok", "do it")
    assert "DONE ok" in memory.resume_text()


def test_log_path_is_under_runs_and_stable(tmp_path: Path) -> None:
    memory = RunMemory(tmp_path, "t")
    first = memory.log_path()
    second = memory.log_path()
    assert first.parent == memory.dirs.chat(memory.conv) / "runs"
    assert first.suffix == ".log"
    assert first == second
