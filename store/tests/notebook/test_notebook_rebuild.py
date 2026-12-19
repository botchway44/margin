
import json
import shutil
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.notebook import Notebook
from chatstore.notebook_rebuild import rebuild


def _make_messages(count: int) -> list[dict]:
    msgs: list[dict] = []
    for i in range(count):
        role: str = "user" if i % 2 == 0 else "assistant"
        msgs.append({"id": f"m{i}", "role": role, "content": f"message {i}"})
    return msgs


@pytest.fixture()
def nb(tmp_path: Path) -> Notebook:
    return Notebook(ChatDirs.at(tmp_path))


def test_rebuild_450_messages(nb: Notebook, tmp_path: Path) -> None:
    conv: str = "c-1"
    messages: list[dict] = _make_messages(450)

    # Sync them in chunks first
    for i in range(0, len(messages), 200):
        nb.sync(conv, messages[i : i + 200])

    # Delete the whole notebook folder
    notebook_folder: Path = tmp_path / "chats" / "c-1" / "notebook"
    shutil.rmtree(notebook_folder)

    result: dict[str, int] = rebuild(nb, conv, messages)
    assert result["expected"] == 450
    assert result["written"] == 450
    assert result["added"] == 450


def test_rebuild_log_deleted_written_kept(nb: Notebook, tmp_path: Path) -> None:
    conv: str = "c-1"
    messages: list[dict] = _make_messages(450)

    for i in range(0, len(messages), 200):
        nb.sync(conv, messages[i : i + 200])

    # Delete only log.jsonl but keep written.json
    notebook_folder: Path = tmp_path / "chats" / "c-1" / "notebook"
    log_path: Path = notebook_folder / "log.jsonl"
    log_path.unlink()

    result: dict[str, int] = rebuild(nb, conv, messages)
    assert result["written"] == 450


def test_second_rebuild_adds_zero(nb: Notebook, tmp_path: Path) -> None:
    conv: str = "c-1"
    messages: list[dict] = _make_messages(450)

    for i in range(0, len(messages), 200):
        nb.sync(conv, messages[i : i + 200])

    notebook_folder: Path = tmp_path / "chats" / "c-1" / "notebook"
    shutil.rmtree(notebook_folder)

    rebuild(nb, conv, messages)
    result: dict[str, int] = rebuild(nb, conv, messages)
    assert result["added"] == 0


def test_invalid_messages_skipped(nb: Notebook, tmp_path: Path) -> None:
    conv: str = "c-1"
    messages: list[dict] = [
        {"id": "m0", "role": "user", "content": "hello"},
        {"role": "user", "content": "no id"},  # missing id
        {"id": 123, "role": "user", "content": "non-str id"},  # non-str id
        {"id": "m1", "role": "bogus", "content": "bad role"},  # bad role
        {"id": "m0", "role": "user", "content": "duplicate"},  # duplicate id
        {"id": "m2", "role": "assistant", "content": "valid"},
    ]

    result: dict[str, int] = rebuild(nb, conv, messages)
    assert result["expected"] == 2  # only m0 and m2 are valid


def test_empty_list(nb: Notebook, tmp_path: Path) -> None:
    conv: str = "c-1"
    result: dict[str, int] = rebuild(nb, conv, [])
    assert result["expected"] == 0
    assert result["written"] == 0
    assert result["added"] == 0

    # Should not break later syncs
    sync_result: dict = nb.sync(conv, [{"id": "x1", "role": "user", "content": "hi"}])
    assert sync_result["added"] == 1


def test_log_order_preserved(nb: Notebook, tmp_path: Path) -> None:
    conv: str = "c-1"
    messages: list[dict] = [
        {"id": "m0", "role": "user", "content": "first"},
        {"id": "m1", "role": "assistant", "content": "second"},
        {"id": "m2", "role": "user", "content": "third"},
    ]

    for i in range(0, len(messages), 200):
        nb.sync(conv, messages[i : i + 200])

    notebook_folder: Path = tmp_path / "chats" / "c-1" / "notebook"
    shutil.rmtree(notebook_folder)

    rebuild(nb, conv, messages)

    log_path: Path = notebook_folder / "log.jsonl"
    lines: list[str] = log_path.read_text(encoding="utf-8").strip().splitlines()
    ids_in_order: list[str] = [json.loads(line)["id"] for line in lines]
    assert ids_in_order == ["m0", "m1", "m2"]
