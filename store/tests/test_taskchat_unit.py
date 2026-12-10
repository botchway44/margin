import pytest
from chatstore.taskchat import open_task_chat


class FakeStore:
    """Minimal in-memory Store double."""

    def __init__(self):
        self.messages: dict[str, dict] = {}
        self.conversations: dict[str, dict] = {}

    def get_many(self, collection: str, ids: list) -> list:
        data = getattr(self, collection)
        return [data.get(i) for i in ids]

    def put(self, collection: str, items: list) -> None:
        data = getattr(self, collection)
        for item in items:
            data[item["id"]] = item


class FakeTaskBook:
    """Minimal in-memory TaskBook double."""

    def __init__(self, tasks: dict[str, dict] | None = None):
        self.tasks = tasks or {}

    def get(self, task_id: str) -> dict:
        if task_id not in self.tasks:
            raise KeyError(f"Task not found: {task_id}")
        return self.tasks[task_id]


def _make_task(
    task_id: str = "t1",
    title: str = "My Task",
    note: str | None = None,
    details: str | None = None,
    status: str = "input",
) -> dict:
    return {
        "id": task_id,
        "title": title,
        "note": note,
        "details": details,
        "status": status,
    }


def test_creates_conversation_on_first_call():
    store = FakeStore()
    book = FakeTaskBook({"t1": _make_task()})
    result = open_task_chat(store, book, "t1")
    assert result == {"conversationId": "task-t1", "created": True}


def test_returns_created_false_on_second_call():
    store = FakeStore()
    book = FakeTaskBook({"t1": _make_task()})
    open_task_chat(store, book, "t1")
    result = open_task_chat(store, book, "t1")
    assert result == {"conversationId": "task-t1", "created": False}


def test_conversation_id_format():
    store = FakeStore()
    book = FakeTaskBook({"abc": _make_task("abc")})
    result = open_task_chat(store, book, "abc")
    assert result["conversationId"] == "task-abc"


def test_conv_fields():
    store = FakeStore()
    book = FakeTaskBook({"t1": _make_task("t1", title="Hello", status="input")})
    open_task_chat(store, book, "t1")
    conv = store.conversations["task-t1"]
    assert conv["taskId"] == "t1"
    assert conv["hiddenFromRecents"] is True
    assert conv["name"] == "Hello"
    assert conv["currNode"] == "task-t1-q"


def test_question_content_uses_note():
    store = FakeStore()
    book = FakeTaskBook({"t1": _make_task("t1", title="Title", note="Note text", details="Details", status="input")})
    open_task_chat(store, book, "t1")
    q = store.messages["task-t1-q"]
    assert "Needs your input: Title" in q["content"]
    assert "Note text" in q["content"]


def test_question_content_falls_back_to_details():
    store = FakeStore()
    book = FakeTaskBook({"t1": _make_task("t1", title="Title", note=None, details="Details text", status="input")})
    open_task_chat(store, book, "t1")
    q = store.messages["task-t1-q"]
    assert "Details text" in q["content"]


def test_question_content_falls_back_to_title():
    store = FakeStore()
    book = FakeTaskBook({"t1": _make_task("t1", title="Title", note=None, details=None, status="input")})
    open_task_chat(store, book, "t1")
    q = store.messages["task-t1-q"]
    assert "Title" in q["content"]


def test_header_for_non_input_status():
    store = FakeStore()
    book = FakeTaskBook({"t1": _make_task("t1", title="Task", note="N", status="open")})
    open_task_chat(store, book, "t1")
    q = store.messages["task-t1-q"]
    assert q["content"].startswith("About this task:")


def test_root_message_structure():
    store = FakeStore()
    book = FakeTaskBook({"t1": _make_task()})
    open_task_chat(store, book, "t1")
    root = store.messages["task-t1-root"]
    assert root["type"] == "root"
    assert root["role"] == "system"
    assert root["parent"] is None
    assert root["children"] == ["task-t1-q"]


def test_question_parent_is_root():
    store = FakeStore()
    book = FakeTaskBook({"t1": _make_task()})
    open_task_chat(store, book, "t1")
    q = store.messages["task-t1-q"]
    assert q["parent"] == "task-t1-root"
    assert q["role"] == "assistant"


def test_unknown_task_raises():
    store = FakeStore()
    book = FakeTaskBook({})
    with pytest.raises(KeyError):
        open_task_chat(store, book, "nonexistent")


def test_task_id_coerced_to_string():
    store = FakeStore()
    book = FakeTaskBook({"42": _make_task("42")})
    result = open_task_chat(store, book, 42)
    assert result["conversationId"] == "task-42"


def test_name_truncated_to_120_chars():
    store = FakeStore()
    long_title = "A" * 200
    book = FakeTaskBook({"t1": _make_task("t1", title=long_title)})
    open_task_chat(store, book, "t1")
    conv = store.conversations["task-t1"]
    assert len(conv["name"]) == 120


def test_timestamps_are_sequential():
    store = FakeStore()
    book = FakeTaskBook({"t1": _make_task()})
    open_task_chat(store, book, "t1")
    root = store.messages["task-t1-root"]
    q = store.messages["task-t1-q"]
    assert q["timestamp"] == root["timestamp"] + 1


def test_does_not_overwrite_existing_messages():
    store = FakeStore()
    book = FakeTaskBook({"t1": _make_task()})
    open_task_chat(store, book, "t1")
    store.messages["task-t1-q"]["content"] = "user edited"
    open_task_chat(store, book, "t1")
    assert store.messages["task-t1-q"]["content"] == "user edited"
