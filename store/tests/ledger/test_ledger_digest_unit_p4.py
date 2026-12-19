from chatstore.ledger_digest import _lines, _written


def test_lines_normal():
    args = {"path": "src/main.py"}
    text = "line one\nline two\nline three"
    result = _lines(args, text)
    assert result == "src/main.py, 3 lines"


def test_lines_empty_text():
    args = {"path": "src/main.py"}
    result = _lines(args, "")
    assert result == "src/main.py, 0 lines"


def test_lines_no_relevant_args():
    args = {"unknown_key": "some value"}
    text = "a\nb"
    result = _lines(args, text)
    assert result == "some value, 2 lines"


def test_written_normal():
    args = {"path": "out.txt", "content": "hello"}
    result = _written(args, "")
    assert result == "out.txt, 5 bytes"


def test_written_no_body():
    args = {"path": "out.txt"}
    result = _written(args, "")
    assert result == "out.txt, 0 bytes"


def test_written_uses_new_string():
    args = {"path": "out.txt", "new_string": "abc"}
    result = _written(args, "")
    assert result == "out.txt, 3 bytes"
