import pytest
from contextlib import nullcontext
from chatstore.node_writer import NodeWriter, local_of


def test_node_writer_fields():
    def write_fn(messages, instruction):
        return "result"

    writer = NodeWriter(write=write_fn, name="test-writer", input_chars=1000)
    assert writer.name == "test-writer"
    assert writer.input_chars == 1000
    assert writer.write_within is None
    assert writer.write([{"role": "user", "content": "hi"}], "summarize") == "result"


def test_node_writer_with_write_within():
    def write_fn(messages, instruction):
        return "ok"

    def write_within_fn(messages, instruction, seconds):
        return f"timed:{seconds}"

    writer = NodeWriter(
        write=write_fn,
        name="w",
        input_chars=500,
        write_within=write_within_fn,
    )
    assert writer.write_within([{"role": "user", "content": "x"}], "inst", 5.0) == "timed:5.0"


def test_local_of_with_server():
    sentinel = object()

    class FakeServer:
        def use(self):
            return nullcontext("http://localhost:1234")

    server = FakeServer()
    result = local_of(server, None)
    assert result is not None
    ctx = result()
    with ctx as url:
        assert url == "http://localhost:1234"


def test_local_of_with_url():
    result = local_of(None, "http://some-host:9999")
    assert result is not None
    with result() as url:
        assert url == "http://some-host:9999"


def test_local_of_returns_none_when_nothing_set():
    assert local_of(None, None) is None


def test_local_of_empty_string_url_returns_none():
    assert local_of(None, "") is None
