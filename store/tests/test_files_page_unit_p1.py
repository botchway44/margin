import os
from pathlib import Path
from unittest.mock import MagicMock

import pytest

from chatstore.files_page import _chat_folder, _top_ok


def test_chat_folder_returns_path_for_real_dir(tmp_path):
    chat_dir = tmp_path / "chat1"
    chat_dir.mkdir()
    dirs = MagicMock()
    dirs.chat.return_value = chat_dir
    assert _chat_folder(dirs, "chat1") == chat_dir


def test_chat_folder_returns_none_for_symlink(tmp_path):
    real_dir = tmp_path / "real"
    real_dir.mkdir()
    link = tmp_path / "link"
    link.symlink_to(real_dir)
    dirs = MagicMock()
    dirs.chat.return_value = link
    assert _chat_folder(dirs, "chat1") is None


def test_chat_folder_returns_none_on_oserror(tmp_path):
    dirs = MagicMock()
    bad_path = MagicMock()
    bad_path.is_dir.side_effect = OSError("permission denied")
    dirs.chat.return_value = bad_path
    assert _chat_folder(dirs, "chat1") is None


def test_top_ok_accepts_normal_name():
    assert _top_ok("notes.txt") is True


def test_top_ok_rejects_pin_file():
    assert _top_ok("pins.json") is False


def test_top_ok_rejects_own_name():
    # OWN_NAMES are folded via _fold; "rules.md" is a typical own name
    assert _top_ok("rules.md") is False
