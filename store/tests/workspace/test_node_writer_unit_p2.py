import pytest
from contextlib import contextmanager
from chatstore.node_writer import make_writer, NodeWriter, NODE_MAX_TOKENS
from chatstore.limits import NODE_INPUT_CHARS


def test_make_writer_returns_none_when_no_providers_and_no_local():
    result = make_writer(None, None)
    assert result is None


def test_make_writer_local_fallback_when_providers_but_no_local():
    @contextmanager
    def fake_providers_cm():
        yield None

    class FakeProviders:
        def current(self):
            return {"provider": "local-small", "model": ""}

        def available(self, provider_id):
            return False

    result = make_writer(FakeProviders(), None)
    assert result is None


def test_make_writer_local_writer_produces_node_writer():
    @contextmanager
    def fake_local():
        yield "http://localhost:1234"

    result = make_writer(None, fake_local)
    assert result is not None
    assert isinstance(result, NodeWriter)
    assert result.name == "local-small"
    assert result.input_chars == NODE_INPUT_CHARS
    assert result.write_within is not None


def test_make_writer_local_write_within_is_callable():
    @contextmanager
    def fake_local():
        yield "http://localhost:1234"

    result = make_writer(None, fake_local)
    assert result is not None
    assert callable(result.write)
    assert callable(result.write_within)
