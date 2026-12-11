"""C-23 slice 2: has_hung_up (client_gone.py) must answer right for any file descriptor number, including 1024 and above (select.select cannot take those)."""

import os
import resource
import socket
import time

import pytest

from chatstore.client_gone import has_hung_up


def pair() -> tuple[socket.socket, socket.socket]:
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen(1)
    client = socket.create_connection(listener.getsockname())
    server, _ = listener.accept()
    listener.close()
    return client, server


def high(connection: socket.socket, number: int) -> socket.socket:
    """The same connection, but held at file descriptor `number`."""
    soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
    if soft < number + 1:
        try:
            resource.setrlimit(resource.RLIMIT_NOFILE, (min(number + 64, hard), hard))
        except (ValueError, OSError):
            pytest.skip("cannot raise the open-file limit above 1024 here")
    os.dup2(connection.fileno(), number)
    connection.detach()
    return socket.socket(fileno=number)


def test_a_live_connection_is_still_there_and_a_closed_one_has_hung_up():
    client, server = pair()
    assert has_hung_up(server) is False
    client.send(b"GET /next HTTP/1.1\r\n")  # bytes of a next request: still there, and not consumed
    time.sleep(0.05)
    assert has_hung_up(server) is False and server.recv(3) == b"GET"
    server.recv(100)
    client.close()
    time.sleep(0.05)
    assert has_hung_up(server) is True
    server.close()


def test_a_live_connection_at_a_file_descriptor_of_1024_or_more_is_still_there_and_a_closed_one_has_hung_up():
    client, server = pair()
    held = high(server, 1105)
    try:
        assert held.fileno() >= 1024
        assert has_hung_up(held) is False
        client.close()
        time.sleep(0.05)
        assert has_hung_up(held) is True
    finally:
        held.close()
