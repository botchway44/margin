import pytest
from chatstore.tree_render import _harmless, plain


def test_harmless_hyphenated():
    import re
    match = re.search(r"node-03", "see node-03 for details")
    assert match is not None
    assert _harmless(match) == "node 03"


def test_harmless_short_form():
    import re
    match = re.search(r"n3", "refer to n3 please")
    assert match is not None
    assert _harmless(match) == "n 3"


def test_harmless_group_form():
    import re
    match = re.search(r"group-12", "open group-12")
    assert match is not None
    assert _harmless(match) == "group 12"


def test_plain_no_refs():
    assert plain("hello world") == "hello world"


def test_plain_multiple_refs():
    result = plain("see node-01 and n5 and group-42")
    assert result == "see node 01 and n 5 and group 42"


def test_plain_empty_string():
    assert plain("") == ""
