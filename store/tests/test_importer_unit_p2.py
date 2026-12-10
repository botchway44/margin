import json
import zipfile
from pathlib import Path

import pytest

from chatstore.importer import ImportResult, import_file, read_sessions


class FakeStore:
    """Minimal stand-in for Store that records puts and tracks existing IDs."""

    def __init__(self, existing_ids: set[str] | None = None):
        self.existing_ids: set[str] = existing_ids or set()
        self.put_calls: list[tuple[str, list[dict]]] = []

    def get_many(self, table: str, ids: list[str]) -> list[dict | None]:
        if table == "conversations":
            return [
                {"id": i} if i in self.existing_ids else None for i in ids
            ]
        return [None] * len(ids)

    def put(self, table: str, rows: list[dict]) -> None:
        self.put_calls.append((table, rows))
        if table == "conversations":
            for row in rows:
                self.existing_ids.add(row["id"])


def _make_jsonl(tmp_path: Path, lines: list[dict]) -> Path:
    path = tmp_path / "chat.jsonl"
    path.write_text("\n".join(json.dumps(line) for line in lines), encoding="utf-8")
    return path


def test_read_sessions_normal(tmp_path: Path) -> None:
    path = _make_jsonl(tmp_path, [
        {"type": "session", "id": "s1", "harness": "llama"},
        {"type": "message", "message": {"role": "user", "content": "hi"}},
        {"type": "message", "message": {"role": "assistant", "content": "hello"}},
    ])
    result = read_sessions(path)
    assert len(result) == 1
    conv, msgs, group = result[0]
    assert conv["id"] == "s1"
    assert "harness" not in conv
    assert len(msgs) == 2
    assert msgs[0]["content"] == "hi"
    assert group is None


def test_read_sessions_zip(tmp_path: Path) -> None:
    jsonl_content = json.dumps({"type": "session", "id": "z1"}) + "\n"
    jsonl_content += json.dumps({"type": "message", "message": {"role": "user", "content": "yo"}}) + "\n"
    zip_path = tmp_path / "export.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("conv1.jsonl", jsonl_content)
    result = read_sessions(zip_path)
    assert len(result) == 1
    assert result[0][0]["id"] == "z1"
    assert len(result[0][1]) == 1


def test_read_sessions_message_before_session_raises(tmp_path: Path) -> None:
    path = _make_jsonl(tmp_path, [
        {"type": "message", "message": {"role": "user", "content": "orphan"}},
    ])
    with pytest.raises(ValueError, match="message record before any session record"):
        read_sessions(path)


def test_import_file_normal(tmp_path: Path) -> None:
    path = _make_jsonl(tmp_path, [
        {"type": "session", "id": "c1", "workspaceId": "ws1"},
        {"type": "message", "message": {"role": "user", "content": "hello"}},
    ])
    store = FakeStore()
    result = import_file(store, path)
    assert result == ImportResult(imported=1, skipped=0, messages=1)
    # workspaceId should be stripped from the conversation
    conv_put = [rows for table, rows in store.put_calls if table == "conversations"][0]
    assert "workspaceId" not in conv_put[0]


def test_import_file_skips_existing(tmp_path: Path) -> None:
    path = _make_jsonl(tmp_path, [
        {"type": "session", "id": "c1"},
        {"type": "message", "message": {"role": "user", "content": "hello"}},
    ])
    store = FakeStore(existing_ids={"c1"})
    result = import_file(store, path)
    assert result == ImportResult(imported=0, skipped=1, messages=0)


def test_import_file_bad_input(tmp_path: Path) -> None:
    path = _make_jsonl(tmp_path, [
        {"type": "message", "message": {"role": "user", "content": "orphan"}},
    ])
    store = FakeStore()
    with pytest.raises(ValueError, match="message record before any session record"):
        import_file(store, path)
