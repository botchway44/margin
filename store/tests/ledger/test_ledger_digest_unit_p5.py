from chatstore.ledger_digest import _shell, _first_hit


def test_shell_normal():
    args = {"command": "ls -la"}
    text = "total 42\ndrwxr-xr-x 2 user user 4096 Jan 1 00:00 file.txt\nexit code 0"
    result = _shell(args, text)
    assert result == "ls -la: exit 0; exit code 0"


def test_shell_no_exit_code():
    args = {"command": "echo hello"}
    text = "some output\nlast line here"
    result = _shell(args, text)
    assert result == "echo hello; last line here"


def test_shell_empty_text():
    args = {"command": "pwd"}
    result = _shell(args, "")
    assert result == "pwd"


def test_first_hit_normal():
    args = {"query": "python decorators"}
    text = "  # First result title\nSecond line\nThird line"
    result = _first_hit(args, text)
    assert result == "python decorators: First result title"


def test_first_hit_empty_text():
    args = {"query": "something"}
    result = _first_hit(args, "")
    assert result == "something"


def test_first_hit_no_relevant_args():
    args = {"nonexistent": 123}
    text = "  - some content here\nmore lines"
    result = _first_hit(args, text)
    assert result == ": some content here"
