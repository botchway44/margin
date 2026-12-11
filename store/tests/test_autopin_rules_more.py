"""Additional tests for autopin_rules.py covering edge cases and branches not tested elsewhere."""

from chatstore.autopin_rules import (
    sensitive, pasted_from_somebody, sentences_of, key_of, same_topic,
    asks, asks_about_text, states_a_rule, is_correction, tool_name,
    is_error_code, prose_like, random_looking, is_address, is_location,
    token_ok, is_hex_id, path_ok, tool_text, health_related,
)
from chatstore.limits import PIN_AUTO_TEXT_CHARS, PIN_AUTO_USER_MESSAGE_CHARS


def test_sensitive_edge_cases() -> None:
    """Empty, short, card digits, and long mixed strings."""
    assert not sensitive("")
    assert not sensitive("hi")
    assert sensitive("4111111111111")  # 13 digits
    assert sensitive("4111 1111 1111 1111")  # spaced
    assert not sensitive("123456789012")  # 12 digits
    assert sensitive("abc123def456ghi789jkl012")  # 24 chars mixed
    assert not sensitive("abcdefghij")  # only letters


def test_pasted_and_sentences() -> None:
    """Pasted text patterns and sentence extraction limits."""
    assert pasted_from_somebody("Hi there\nMore text", ["Hi there", "More text"])
    assert pasted_from_somebody("Content\nBest regards", ["Content", "Best regards"])
    assert pasted_from_somebody("What?\nMore", ["What?", "More"])
    assert sentences_of("a" * (PIN_AUTO_USER_MESSAGE_CHARS + 1)) == []
    assert sentences_of("text\n```python\ncode\n```\nmore") == []


def test_key_and_topic() -> None:
    """Key extraction and topic matching."""
    assert key_of("call me Alice") == "name"
    assert key_of("my name is Bob") == "name"
    assert key_of("my budget is 5000") == "budget"
    assert key_of("my launch date is June") == "launch-date"
    assert same_topic("launch", "launch-date")
    assert same_topic("launch-date", "launch")
    assert not same_topic("launch", "budget")
    assert not same_topic(None, "launch")
    assert not same_topic("launch", None)


def test_asks_and_rules() -> None:
    """Question detection, text requests, and rule limits."""
    assert asks("What is this?")
    assert asks("How does it work?")
    assert not asks("Statement.")
    assert asks_about_text("summarize this")
    assert asks_about_text("translate to French")
    assert not asks_about_text("my budget is 5000")
    assert not states_a_rule("always " + "a" * PIN_AUTO_TEXT_CHARS)
    assert not states_a_rule("always?")
    assert not states_a_rule("what is always?")


def test_correction_and_tool_name() -> None:
    """Correction detection and tool name validation."""
    assert is_correction("actually the budget is 5000")
    assert is_correction("the budget changed to 6000")
    assert not is_correction("not a correction")
    assert tool_name("exec_shell_command") == "exec_shell_command"
    assert tool_name("write_file") == "write_file"
    assert tool_name("tool with spaces") == "a tool"
    assert tool_name("tool@special") == "a tool"
    assert tool_name("") == "a tool"


def test_token_classification() -> None:
    """Error codes, prose-like paths, random strings, addresses, locations."""
    assert is_error_code("E-4471")
    assert is_error_code("HTTP404")
    assert not is_error_code("not an error")
    assert prose_like("https://example.com/never-ask-before-deleting-files")
    assert not prose_like("https://example.com/file.txt")
    assert prose_like("/home/user/never-ask-before-deleting-files")
    assert random_looking("abc123def456ghi789")
    assert not random_looking("short")
    assert is_address("http://example.com")
    assert is_address("https://example.com")
    assert not is_address("/home/user")
    assert is_location("http://example.com")
    assert is_location("/home/user")
    assert is_location("~/file")
    assert not is_location("file.txt")


def test_token_ok_and_hex() -> None:
    """Token validation edge cases and hex ID detection."""
    assert not token_ok("")
    assert not token_ok("a" * 81)
    assert not token_ok("café")
    assert not token_ok("line1\nline2")
    assert not token_ok("a" * 13)
    assert not token_ok("1234567890abcdef")
    assert is_hex_id("abcdef1")
    assert is_hex_id("1234567890ab")
    assert not is_hex_id("abcdef")
    assert not is_hex_id("abcdef1234567")


def test_path_and_tool_text() -> None:
    """Path validation and tool text formatting."""
    assert not path_ok("")
    assert not path_ok("/" + "a" * 80)
    assert not path_ok("/home/.ssh/id_rsa")
    assert not path_ok("/home/.aws/credentials")
    assert not path_ok("/home/.env")
    assert tool_text("E-4471", "exec_shell_command", True) == "Error E-4471 from exec_shell_command"
    assert tool_text("E-4471", "exec_shell_command", False) == "E-4471 from exec_shell_command"
    assert tool_text("file.txt", "tool with spaces", False) == "file.txt from a tool"


def test_health_related() -> None:
    """Health-related sentence detection."""
    assert health_related("my medication is working")
    assert health_related("I have diabetes")
    assert health_related("the doctor said")
    assert not health_related("my budget is 5000")
