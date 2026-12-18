from chatstore.ledger_digest import failed, _last_line


def test_failed_normal():
    assert failed("error: something went wrong") is True
    assert failed("Traceback (most recent call last):") is True
    assert failed("exit code 1") is True
    assert failed("all good, exit code 0") is False
    assert failed("just some normal output") is False


def test_failed_edge_case():
    # Empty string does not match FAIL_START and has no exit code
    assert failed("") is False
    # Exit code 0 is not a failure
    assert failed("returned 0") is False
    # Non-zero exit code is a failure
    assert failed("returned 2") is True
    # "failed" at start matches
    assert failed("failed to connect") is True
    # "failed" not at start does not match FAIL_START, but check exit code
    assert failed("the test failed") is False


def test_failed_bad_input():
    # Text that looks like it starts with error but has leading whitespace
    assert failed("   error: bad") is True
    # Case insensitive
    assert failed("ERROR: bad") is True
    assert failed("FATAL crash") is True
    # "denied" at start
    assert failed("permission denied") is True


def test_last_line_normal():
    assert _last_line("hello\nworld") == "world"
    assert _last_line("one\ntwo\nthree") == "three"


def test_last_line_edge_case():
    # Empty string returns empty string
    assert _last_line("") == ""
    # Only whitespace lines returns empty string
    assert _last_line("   \n\t\n  ") == ""
    # Strips whitespace from the last line
    assert _last_line("first\n  last line  ") == "last line"


def test_last_line_bad_input():
    # Single line with no newline
    assert _last_line("only") == "only"
    # Trailing newline means last non-empty line is still returned
    assert _last_line("line1\nline2\n") == "line2"
