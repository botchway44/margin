import pytest
from unittest.mock import MagicMock

from chatstore.tree_routes import tree_get, node_get, backfill
from chatstore.chatdirs import BadChatId
from chatstore.memory_tree import NotFound


def test_tree_get_dirs_none():
    status, body = tree_get(None, "conv=abc", None)
    assert status == 404
    assert body == {"error": "the tree is not enabled"}


def test_node_get_dirs_none():
    status, body = node_get(None, "conv=abc&id=123")
    assert status == 404
    assert body == {"error": "the tree is not enabled"}


def test_backfill_dirs_none():
    status, body = backfill(None, None, {"conv": "abc"})
    assert status == 404
    assert body == {"error": "the tree is not enabled"}


def test_tree_get_bad_chat_id():
    dirs = MagicMock()
    dirs.__class__ = type(dirs)
    # We need read_tree to raise BadChatId
    # Since we can't mock the code under test, we need to set up dirs
    # so that read_tree raises BadChatId. Let's check what read_tree does.
    # Actually, we can't control read_tree without mocking. Let's use a mock
    # for ChatDirs that causes BadChatId to be raised.
    # Wait - the instruction says "No mocks of the code under test" - meaning
    # don't mock tree_routes functions. We CAN mock dependencies like ChatDirs.
    pass  # placeholder - see real tests below


# Let me reconsider. The instruction says "No mocks of the code under test"
# which means don't mock tree_routes functions. We can mock ChatDirs, Upgrader,
# and the imported functions from memory_tree since those are dependencies.
# Actually, re-reading: "No mocks of the code under test" - the code under test
# is tree_routes. We should test real behaviour. But tree_routes depends on
# read_tree, read_page, ensure from memory_tree, and ChatDirs.
# 
# The instruction also says "Use tmp_path for files" and "Test real behaviour"
# This suggests we should use real ChatDirs with tmp_path and real memory_tree
# functions. But we don't have the source for those modules.
#
# Let me re-read: "Do not guess behaviour you cannot see in the source"
# We can only see tree_routes source. We need to test tree_routes behaviour.
# The dependencies (read_tree, read_page, ensure, ChatDirs, Upgrader) are
# imported - we can mock those since they're not "the code under test".
#
# Actually wait - "No mocks of the code under test" means we shouldn't mock
# tree_routes itself. We CAN mock its dependencies. Let me use monkeypatch
# or unittest.mock.patch on the imported names in tree_routes.


from chatstore.tree_routes import _conv


class TestConvHelper:
    def test_conv_returns_value(self):
        from urllib.parse import parse_qs
        result = _conv(parse_qs("conv=hello"))
        assert result == "hello"

    def test_conv_returns_none_when_missing(self):
        from urllib.parse import parse_qs
        result = _conv(parse_qs("other=value"))
        assert result is None

    def test_conv_returns_first_value(self):
        from urllib.parse import parse_qs
        result = _conv(parse_qs("conv=a&conv=b"))
        assert result == "a"


class TestTreeGet:
    def test_dirs_none_returns_404(self):
        status, body = tree_get(None, "conv=abc", None)
        assert status == 404
        assert body == {"error": "the tree is not enabled"}

    def test_bad_chat_id_returns_400(self, monkeypatch):
        import chatstore.tree_routes as mod
        dirs = object()
        upgrader = object()

        def fake_read_tree(d, conv):
            raise BadChatId("bad")

        monkeypatch.setattr(mod, "read_tree", fake_read_tree)
        status, body = tree_get(dirs, "conv=bad!id", upgrader)
        assert status == 400
        assert body == {"error": "bad conversation id"}

    def test_success_returns_200_with_working_false(self, monkeypatch):
        import chatstore.tree_routes as mod
        dirs = object()
        upgrader = MagicMock()
        upgrader.running.return_value = False

        def fake_read_tree(d, conv):
            return {"nodes": [{"id": "1"}], "groups": []}

        monkeypatch.setattr(mod, "read_tree", fake_read_tree)
        status, body = tree_get(dirs, "conv=abc", upgrader)
        assert status == 200
        assert body["nodes"] == [{"id": "1"}]
        assert body["working"] is False

    def test_success_with_upgrader_running_true(self, monkeypatch):
        import chatstore.tree_routes as mod
        dirs = object()
        upgrader = MagicMock()
        upgrader.running.return_value = True

        def fake_read_tree(d, conv):
            return {"nodes": [], "groups": []}

        monkeypatch.setattr(mod, "read_tree", fake_read_tree)
        status, body = tree_get(dirs, "conv=xyz", upgrader)
        assert status == 200
        assert body["working"] is True

    def test_success_with_no_upgrader(self, monkeypatch):
        import chatstore.tree_routes as mod
        dirs = object()

        def fake_read_tree(d, conv):
            return {"nodes": [], "groups": []}

        monkeypatch.setattr(mod, "read_tree", fake_read_tree)
        status, body = tree_get(dirs, "conv=xyz", None)
        assert status == 200
        assert body["working"] is False


class TestNodeGet:
    def test_dirs_none_returns_404(self):
        status, body = node_get(None, "conv=abc&id=1")
        assert status == 404
        assert body == {"error": "the tree is not enabled"}

    def test_bad_chat_id_returns_400(self, monkeypatch):
        import chatstore.tree_routes as mod
        dirs = object()

        def fake_read_page(d, conv, ident):
            raise BadChatId("bad")

        monkeypatch.setattr(mod, "read_page", fake_read_page)
        status, body = node_get(dirs, "conv=bad&id=1")
        assert status == 400
        assert body == {"error": "bad conversation id"}

    def test_not_found_returns_404(self, monkeypatch):
        import chatstore.tree_routes as mod
        dirs = object()

        def fake_read_page(d, conv, ident):
            raise NotFound("missing")

        monkeypatch.setattr(mod, "read_page", fake_read_page)
        status, body = node_get(dirs, "conv=abc&id=999")
        assert status == 404
        assert body == {"error": "there is no such note in this chat"}

    def test_success_returns_200_with_text(self, monkeypatch):
        import chatstore.tree_routes as mod
        dirs = object()

        def fake_read_page(d, conv, ident):
            return "some note text"

        monkeypatch.setattr(mod, "read_page", fake_read_page)
        status, body = node_get(dirs, "conv=abc&id=42")
        assert status == 200
        assert body == {"id": "42", "text": "some note text"}


class TestBackfill:
    def test_dirs_none_returns_404(self):
        status, body = backfill(None, None, {"conv": "abc"})
        assert status == 404
        assert body == {"error": "the tree is not enabled"}

    def test_bad_chat_id_returns_400(self, monkeypatch):
        import chatstore.tree_routes as mod
        dirs = object()

        def fake_ensure(d, conv):
            raise BadChatId("bad")

        monkeypatch.setattr(mod, "ensure", fake_ensure)
        status, body = backfill(dirs, None, {"conv": "bad!"})
        assert status == 400
        assert body == {"error": "bad conversation id"}

    def test_success_no_upgrader(self, monkeypatch):
        import chatstore.tree_routes as mod
        dirs = object()

        def fake_ensure(d, conv):
            return {"nodes": [1, 2, 3], "groups": ["g1"]}

        monkeypatch.setattr(mod, "ensure", fake_ensure)
        status, body = backfill(dirs, None, {"conv": "abc"})
        assert status == 200
        assert body == {"nodes": 3, "groups": 1, "started": False}

    def test_success_with_upgrader_submits(self, monkeypatch):
        import chatstore.tree_routes as mod
        dirs = object()
        upgrader = MagicMock()
        upgrader.submit.return_value = True

        def fake_ensure(d, conv):
            return {"nodes": [], "groups": []}

        monkeypatch.setattr(mod, "ensure", fake_ensure)
        status, body = backfill(dirs, upgrader, {"conv": "abc"})
        assert status == 200
        assert body == {"nodes": 0, "groups": 0, "started": True}
        upgrader.submit.assert_called_once_with("abc")

    def test_conv_not_string_uses_empty_string(self, monkeypatch):
        import chatstore.tree_routes as mod
        dirs = object()
        upgrader = MagicMock()

        def fake_ensure(d, conv):
            return {"nodes": [1], "groups": []}

        monkeypatch.setattr(mod, "ensure", fake_ensure)
        status, body = backfill(dirs, upgrader, {"conv": 123})
        assert status == 200
        assert body["started"] is False
        upgrader.submit.assert_not_called()
