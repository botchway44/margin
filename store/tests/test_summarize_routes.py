"""POST /api/summarize: the answers and messages no other test reads (summarize_routes.py). Same on the code before and after the route moved out of server.py."""

import http.client
import json
import threading
from pathlib import Path

import pytest

from chatstore import sourcelog, summarize
from chatstore.db import Store
from chatstore.providers import Providers
from chatstore.server import make_server

from test_providers import fake_claude, make
from test_summarize import fake_model

ASK = {"messages": [{"role": "user", "content": "hi"}], "prompt": "Summarize."}


@pytest.fixture
def logs(tmp_path: Path):
    sourcelog.configure(tmp_path / "logs")
    yield tmp_path / "logs"
    sourcelog.configure(None)


def serve(**options):
    server = make_server(Store(":memory:"), **options)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def post(server, raw: bytes | None, content_type: str | None = "application/json", length: str | None = None) -> tuple[int, dict]:
    conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=10)
    conn.putrequest("POST", "/api/summarize")
    if content_type:
        conn.putheader("content-type", content_type)
    conn.putheader("content-length", length if length is not None else str(len(raw or b"")))
    conn.endheaders(raw)
    reply = conn.getresponse()
    return reply.status, json.loads(reply.read() or b"{}")


def test_the_content_type_is_checked_before_the_body(tmp_path):
    server = serve()
    try:
        assert post(server, json.dumps(ASK).encode(), "text/plain") == (415, {"error": "content-type must be application/json"})
        assert post(server, b"not json at all", "text/plain")[0] == 415
        assert post(server, b"{}", None)[0] == 415
    finally:
        server.shutdown()


def test_a_bad_body_is_a_400_with_the_reason_and_a_bad_content_length_is_too():
    server = serve()
    try:
        status, body = post(server, b"not json at all")
        assert status == 400 and body["error"].startswith("bad request: ")
        assert post(server, b'{"messages": [], "prompt": "   "}') == (400, {"error": "bad request: need messages (a list) and prompt (text)"})
        assert post(server, b'{"prompt": "x"}') == (400, {"error": "bad request: 'messages'"})
        assert post(server, b'{"messages": []}') == (400, {"error": "bad request: 'prompt'"})
        assert post(server, b'{"messages": [], "prompt": 7}')[1] == {"error": "bad request: need messages (a list) and prompt (text)"}
        assert post(server, b"", length="abc") == (400, {"error": "bad request: invalid literal for int() with base 10: 'abc'"})
        assert post(server, b"")[0] == 400  # an empty body is not JSON
    finally:
        server.shutdown()


def test_a_body_that_is_not_an_object_is_the_stores_plain_500_not_a_dropped_connection():
    server = serve()
    try:
        assert post(server, b"[1, 2]") == (500, {"error": "the store hit an unexpected problem"})
        assert post(server, b"null") == (500, {"error": "the store hit an unexpected problem"})
    finally:
        server.shutdown()


def test_a_summary_from_the_small_model_names_the_model_the_path_and_is_logged_without_the_chat(logs):
    model, seen, url = fake_model("Done.")
    server = serve(summary_url=url)
    try:
        status, body = post(server, json.dumps(ASK).encode())
    finally:
        server.shutdown(); model.shutdown()
    assert status == 200 and set(body) == {"summary", "model", "prompt_tokens", "wall_ms", "path"}
    assert body["model"] == "gemma.gguf" and body["prompt_tokens"] == 42 and body["path"] == "small-ok"
    text = (logs / "summaries.log").read_text()
    assert "summary.done" in text and "provider=local-small" in text and "turns=1" in text and "chars=5" in text and "prompt_tokens=42" in text


def test_a_summary_cut_off_twice_is_a_502_with_no_fallback_key(logs):
    model, seen, url = fake_model("It was going to say", finish="length")
    server = serve(summary_url=url)
    before = summarize.PATH_COUNTS["fallback"]
    try:
        status, body = post(server, json.dumps(ASK).encode())
    finally:
        server.shutdown(); model.shutdown()
    assert status == 502 and set(body) == {"error"} and len(seen) == 2
    assert summarize.PATH_COUNTS["fallback"] == before + 1  # a cut-off summary is counted as a fallback
    assert "summary.failed" in (logs / "summaries.log").read_text()


def test_the_chat_model_choice_is_refused_and_logged(tmp_path, logs):
    server = serve(providers=Providers(tmp_path / "c.json", tmp_path / "run", local_available=False))
    try:
        assert post(server, json.dumps(ASK).encode()) == (503, {"error": "the chat model is chosen to write summaries", "fallback": True})
    finally:
        server.shutdown()
    text = (logs / "summaries.log").read_text()
    assert "summary.refused" in text and "provider=chat-model" in text and "the chat model is chosen" in text


def choose_claude(tmp_path: Path, claude: str):
    providers = make(tmp_path, claude=claude)
    providers.choose("claude", "sonnet", allow_external=True)
    return serve(providers=providers)


def test_an_outside_writer_that_works_answers_the_fixed_shape(tmp_path, logs):
    server = choose_claude(tmp_path, fake_claude(tmp_path))
    try:
        status, body = post(server, json.dumps(ASK).encode())
    finally:
        server.shutdown()
    assert status == 200 and set(body) == {"summary", "model", "prompt_tokens", "wall_ms"}
    assert body["summary"] == "CLAUDE SUMMARY" and body["prompt_tokens"] == 0 and isinstance(body["wall_ms"], int)
    text = (logs / "summaries.log").read_text()
    assert "summary.done" in text and "provider=claude" in text and "chars=14" in text


def test_an_outside_writer_that_fails_is_a_502_that_says_no_fallback(tmp_path, logs):
    server = choose_claude(tmp_path, fake_claude(tmp_path, reply="rate limited", error=True))
    try:
        status, body = post(server, json.dumps(ASK).encode())
    finally:
        server.shutdown()
    assert status == 502 and body["fallback"] is False and "rate limited" in body["error"]
    assert "summary.failed" in (logs / "summaries.log").read_text()
