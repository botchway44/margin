import pytest
from chatstore.jobparent import check_parent, parent_title
from chatstore.schedule import JobError


class FakeStore:
    """Minimal stand-in for Store that only implements get_many for conversations."""

    def __init__(self, conversations: dict[str, dict]):
        self._conversations = conversations

    def get_many(self, table: str, ids: list[str]) -> list:
        if table == "conversations":
            return [self._conversations.get(cid) for cid in ids]
        return [None] * len(ids)


# --- check_parent tests ---


def test_check_parent_none_and_empty():
    """None and empty string both return None (no parent)."""
    store = FakeStore({})
    assert check_parent(store, None) is None
    assert check_parent(store, "") is None


def test_check_parent_valid_existing_chat():
    """A valid chat id that exists in the store is returned as-is."""
    store = FakeStore({"abc123": {"name": "My Chat"}})
    assert check_parent(store, "abc123") == "abc123"


def test_check_parent_invalid_format_raises():
    """A string that doesn't match CHAT_ID pattern raises JobError."""
    store = FakeStore({})
    with pytest.raises(JobError, match="not a valid chat id"):
        check_parent(store, "has spaces!")


def test_check_parent_nonexistent_chat_raises():
    """A well-formed id that doesn't exist in the store raises JobError."""
    store = FakeStore({})
    with pytest.raises(JobError, match="does not exist"):
        check_parent(store, "validid123")


# --- parent_title tests ---


def test_parent_title_returns_chat_name():
    """When the job has a parent and the chat exists, return its name."""
    store = FakeStore({"chat1": {"name": "Planning"}})
    job = {"parent": "chat1"}
    assert parent_title(store, job) == "Planning"


def test_parent_title_no_parent_returns_none():
    """When the job has no parent (None or missing), return None."""
    store = FakeStore({})
    assert parent_title(store, {"parent": None}) is None
    assert parent_title(store, {}) is None


def test_parent_title_deleted_chat_returns_none():
    """When the parent chat no longer exists, return None."""
    store = FakeStore({})
    job = {"parent": "gone_chat"}
    assert parent_title(store, job) is None


def test_parent_title_untitled_chat():
    """When the chat exists but has no name, return 'Untitled chat'."""
    store = FakeStore({"chat2": {"name": ""}})
    job = {"parent": "chat2"}
    assert parent_title(store, job) == "Untitled chat"
