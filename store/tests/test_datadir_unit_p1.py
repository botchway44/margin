import socket
import pytest
from chatstore.datadir import Result, store_is_running


def test_result_fields():
    r = Result("current", "some message")
    assert r.status == "current"
    assert r.message == "some message"


def test_result_frozen():
    r = Result("fresh", "no data folder yet")
    with pytest.raises(AttributeError):
        r.status = "moved"


def test_store_is_running_false_on_closed_port(tmp_path):
    # Bind a socket to find a free port, then close it so nothing is listening.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        free_port = s.getsockname()[1]
    assert store_is_running(free_port) is False


def test_store_is_running_true_when_server_listening(tmp_path):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as srv:
        srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        srv.bind(("127.0.0.1", 0))
        port = srv.getsockname()[1]
        srv.listen(1)
        assert store_is_running(port) is True


def test_store_is_running_bad_port(tmp_path):
    # Port 0 is not a valid connect target; should return False.
    assert store_is_running(0) is False
