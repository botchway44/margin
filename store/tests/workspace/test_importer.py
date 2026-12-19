import json
import zipfile
from pathlib import Path

from chatstore.db import Store
from chatstore.importer import import_file


def session(conv_id: str, n: int) -> str:
    lines = [{"harness": "llama.app", "type": "session", "id": conv_id, "name": f"chat {conv_id}", "currNode": "m1", "lastModified": 5}]
    lines += [
        {"type": "message", "message": {"id": f"{conv_id}-m{i}", "convId": conv_id, "timestamp": i, "role": "user", "content": f"hi {i}", "parent": None, "children": [], "toolCalls": [{"name": "x"}] if i == 0 else None}}
        for i in range(n)
    ]
    return "\n".join(json.dumps(x) for x in lines)


def make_zip(path: Path) -> Path:
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("a.jsonl", session("a", 2))
        z.writestr("b.jsonl", session("b", 3))
        z.writestr("settings.json", "{}")  # not a chat, ignored
    return path


def test_imports_every_conversation_with_its_messages(tmp_path: Path):
    store = Store(str(tmp_path / "db"))
    result = import_file(store, make_zip(tmp_path / "x.zip"))
    assert (result.imported, result.skipped, result.messages) == (2, 0, 5)
    conv = store.get_many("conversations", ["a"])[0]
    assert conv["name"] == "chat a" and "type" not in conv and "harness" not in conv
    assert len(store.query("messages", "convId", "eq", "b")) == 3
    first = store.get_many("messages", ["a-m0"])[0]
    assert first["toolCalls"] == '[{"name": "x"}]'  # stored as text, like the UI does


def test_importing_twice_skips_instead_of_duplicating_or_overwriting(tmp_path: Path):
    store = Store(str(tmp_path / "db"))
    archive = make_zip(tmp_path / "x.zip")
    import_file(store, archive)
    store.put("conversations", [{"id": "a", "name": "renamed by me", "lastModified": 9}])
    again = import_file(store, archive)
    assert (again.imported, again.skipped) == (0, 2)
    assert store.get_many("conversations", ["a"])[0]["name"] == "renamed by me"
    assert len(store.all("messages")) == 5
