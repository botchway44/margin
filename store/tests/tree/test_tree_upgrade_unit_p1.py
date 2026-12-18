import pytest
from unittest.mock import MagicMock
from chatstore.tree_upgrade import Upgrader


def test_submit_returns_false_when_no_pending_nodes(tmp_path):
    """Edge case: submit returns False when there are no pending nodes."""
    dirs = MagicMock()
    upgrader = Upgrader(
        dirs=dirs,
        writer=lambda: None,
        model_idle=lambda: True,
        sleep=lambda _: None,
        background=False,
    )
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr("chatstore.tree_upgrade.pending", lambda d, c: [])
        assert upgrader.submit("conv1") is False


def test_submit_returns_false_when_writer_is_none(tmp_path):
    """Bad input: submit returns False when writer() returns None."""
    dirs = MagicMock()
    upgrader = Upgrader(
        dirs=dirs,
        writer=lambda: None,
        model_idle=lambda: True,
        sleep=lambda _: None,
        background=False,
    )
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr("chatstore.tree_upgrade.pending", lambda d, c: ["node1"])
        assert upgrader.submit("conv1") is False


def test_submit_returns_false_when_already_running(tmp_path):
    """Edge case: submit returns False when the conversation is already in _running."""
    dirs = MagicMock()
    upgrader = Upgrader(
        dirs=dirs,
        writer=lambda: None,
        model_idle=lambda: True,
        sleep=lambda _: None,
        background=False,
    )
    upgrader._running.add("conv1")
    assert upgrader.submit("conv1") is False


def test_running_returns_false_for_unknown_conversation(tmp_path):
    """Normal case: running returns False for a conversation not being upgraded."""
    dirs = MagicMock()
    upgrader = Upgrader(
        dirs=dirs,
        writer=lambda: None,
        model_idle=lambda: True,
        sleep=lambda _: None,
        background=False,
    )
    assert upgrader.running("unknown_conv") is False


def test_running_returns_true_when_conversation_in_running_set(tmp_path):
    """Normal case: running returns True when the conversation is tracked."""
    dirs = MagicMock()
    upgrader = Upgrader(
        dirs=dirs,
        writer=lambda: None,
        model_idle=lambda: True,
        sleep=lambda _: None,
        background=False,
    )
    upgrader._running.add("conv1")
    assert upgrader.running("conv1") is True


def test_running_returns_false_after_conversation_removed(tmp_path):
    """Edge case: running returns False after the conversation is discarded from _running."""
    dirs = MagicMock()
    upgrader = Upgrader(
        dirs=dirs,
        writer=lambda: None,
        model_idle=lambda: True,
        sleep=lambda _: None,
        background=False,
    )
    upgrader._running.add("conv1")
    upgrader._running.discard("conv1")
    assert upgrader.running("conv1") is False
