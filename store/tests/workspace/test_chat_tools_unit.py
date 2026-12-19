import pytest
from chatstore.chat_tools import PUBLIC_CHAT_TOOLS


def test_is_frozenset():
    assert isinstance(PUBLIC_CHAT_TOOLS, frozenset)


def test_contains_get_datetime():
    assert "get_datetime" in PUBLIC_CHAT_TOOLS


def test_contains_run_javascript():
    assert "run_javascript" in PUBLIC_CHAT_TOOLS


def test_contains_web_fetch():
    assert "web_fetch" in PUBLIC_CHAT_TOOLS


def test_contains_web_search():
    assert "web_search" in PUBLIC_CHAT_TOOLS


def test_contains_notebook_tools():
    assert "notebook_index" in PUBLIC_CHAT_TOOLS
    assert "notebook_search" in PUBLIC_CHAT_TOOLS
    assert "notebook_read" in PUBLIC_CHAT_TOOLS
    assert "notebook_resume" in PUBLIC_CHAT_TOOLS


def test_contains_file_and_shell_tools():
    assert "read_file" in PUBLIC_CHAT_TOOLS
    assert "write_file" in PUBLIC_CHAT_TOOLS
    assert "edit_file" in PUBLIC_CHAT_TOOLS
    assert "file_glob_search" in PUBLIC_CHAT_TOOLS
    assert "grep_search" in PUBLIC_CHAT_TOOLS
    assert "exec_shell_command" in PUBLIC_CHAT_TOOLS
    assert "background_task" in PUBLIC_CHAT_TOOLS
    assert "get_info" in PUBLIC_CHAT_TOOLS


def test_does_not_contain_private_tools():
    assert "search_chats" not in PUBLIC_CHAT_TOOLS
    assert "read_media" not in PUBLIC_CHAT_TOOLS


def test_all_elements_are_strings():
    for item in PUBLIC_CHAT_TOOLS:
        assert isinstance(item, str)


def test_no_empty_strings():
    for item in PUBLIC_CHAT_TOOLS:
        assert item != ""


def test_no_duplicates_by_construction():
    # frozenset guarantees uniqueness; verify length matches expected distinct names
    expected = {
        "get_datetime", "run_javascript", "web_fetch", "web_search",
        "notebook_index", "notebook_search", "notebook_read", "notebook_resume",
        "read_file", "write_file", "edit_file", "file_glob_search",
        "grep_search", "exec_shell_command", "background_task", "get_info",
    }
    assert len(PUBLIC_CHAT_TOOLS) == len(expected)
