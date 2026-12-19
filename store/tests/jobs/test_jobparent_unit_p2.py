import pytest
from chatstore.jobparent import job_block, find_parent
from chatstore.schedule import JobError


class FakeStore:
    """Minimal stand-in for Store with only the methods job_block and find_parent use."""

    def __init__(self, conversations=None, messages=None, tool_messages=None):
        self._conversations = conversations or {}
        self._messages = messages or {}
        self._tool_messages = tool_messages or []

    def get_many(self, table, ids):
        if table == "conversations":
            return [self._conversations.get(cid) for cid in ids]
        if table == "messages":
            return [self._messages.get(mid) for mid in ids]
        raise ValueError(f"unknown table {table}")

    def messages_containing(self, role, text):
        return [m for m in self._tool_messages if m.get("role") == role and text in str(m.get("content", ""))]


# ── job_block ────────────────────────────────────────────────────────────────


def test_job_block_normal_with_parent():
    store = FakeStore(conversations={"chat1": {"name": "My Chat"}})
    job = {
        "id": "j1",
        "name": "Daily summary",
        "parent": "chat1",
        "schedule": "0 9 * * *",
        "lastStatus": "ok",
        "prompt": "Summarize everything",
    }
    result = job_block(store, job)
    assert 'made in the chat "My Chat" (id chat1)' in result
    assert "Daily summary" in result
    assert "0 9 * * *" in result
    assert "ok" in result
    assert "Summarize everything" in result


def test_job_block_no_parent():
    store = FakeStore()
    job = {
        "id": "j2",
        "name": "Task job",
        "schedule": "every hour",
        "lastStatus": None,
        "prompt": "Do stuff",
    }
    result = job_block(store, job)
    assert "not made in a chat" in result
    assert "none yet" in result
    assert "Do stuff" in result


def test_job_block_deleted_parent():
    store = FakeStore()  # conversation does not exist
    job = {
        "id": "j3",
        "name": "Orphan",
        "parent": "gone_chat",
        "schedule": "weekly",
        "lastStatus": "error",
        "prompt": "Clean up",
    }
    result = job_block(store, job)
    assert "made in chat gone_chat, which has been deleted" in result


# ── find_parent ──────────────────────────────────────────────────────────────


def test_find_parent_found():
    tool_msg = {
        "role": "tool",
        "convId": "chat42",
        "parent": "msg10",
        "content": "Created job abc123 successfully",
    }
    call_msg = {"toolCalls": "schedule_create"}
    store = FakeStore(
        conversations={"chat42": {"name": "Origin"}},
        messages={"msg10": call_msg},
        tool_messages=[tool_msg],
    )
    assert find_parent(store, "abc123") == "chat42"


def test_find_parent_skips_system_chats():
    tool_msg = {
        "role": "tool",
        "convId": "sched-001",
        "parent": "msg10",
        "content": "Created job abc123 successfully",
    }
    call_msg = {"toolCalls": "schedule_create"}
    store = FakeStore(
        conversations={"sched-001": {"name": "Scheduler"}},
        messages={"msg10": call_msg},
        tool_messages=[tool_msg],
    )
    assert find_parent(store, "abc123") is None


def test_find_parent_not_found():
    store = FakeStore()
    assert find_parent(store, "nonexistent") is None
