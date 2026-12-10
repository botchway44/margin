import pytest
from chatstore.memory_files import BadRequest, NotFound


def test_bad_request_is_value_error():
    """BadRequest inherits from ValueError."""
    assert issubclass(BadRequest, ValueError)


def test_not_found_is_lookup_error():
    """NotFound inherits from LookupError."""
    assert issubclass(NotFound, LookupError)


def test_bad_request_message(tmp_path):
    """BadRequest carries a plain-text message."""
    err = BadRequest("unknown name")
    assert str(err) == "unknown name"
    assert isinstance(err, ValueError)


def test_not_found_raised_and_caught(tmp_path):
    """NotFound can be raised and caught as LookupError."""
    with pytest.raises(NotFound) as exc_info:
        raise NotFound("file missing")
    assert "file missing" in str(exc_info.value)
    assert isinstance(exc_info.value, LookupError)


def test_bad_request_caught_as_value_error(tmp_path):
    """BadRequest is caught by except ValueError."""
    with pytest.raises(ValueError):
        raise BadRequest("bad input")
