import json
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from chatstore.db import Store
from chatstore.server import make_server
from chatstore.summarize import SummaryTruncated, SummaryUnavailable, flatten, summarize


def fake_model(reply: str, finish: str = "stop"):
    """A stand-in for the small model's server. Records the request it received."""
    seen: list[dict] = []

    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            seen.append(json.loads(self.rfile.read(int(self.headers["content-length"]))))
            body = json.dumps(
                {"model": "/models/gemma.gguf", "usage": {"prompt_tokens": 42},
                 "choices": [{"message": {"content": reply}, "finish_reason": finish}]}
            ).encode()
            self.send_response(200); self.send_header("content-length", str(len(body))); self.end_headers(); self.wfile.write(body)

        def log_message(self, *a): pass

    server = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, seen, f"http://127.0.0.1:{server.server_port}"


def test_the_instruction_goes_last_and_images_become_a_marker():
    model, seen, url = fake_model("  The summary.  ")
    try:
        messages = [
            {"role": "system", "content": "sys"},
            {"role": "user", "content": [{"type": "text", "text": "look"}, {"type": "image_url", "image_url": {"url": "data:x"}}]},
            {"role": "assistant", "content": ""},  # empty messages are dropped
            {"role": "tool", "content": "not sent"},
        ]
        result = summarize(url, messages, "Summarize.")
        sent = seen[0]["messages"]
        assert result.text == "The summary." and result.model == "gemma.gguf" and result.prompt_tokens == 42
        assert sent[-1] == {"role": "user", "content": "Summarize."}
        assert sent[1]["content"] == "look\n[an image was attached here]"
        assert [m["role"] for m in sent] == ["system", "user", "user"]
    finally:
        model.shutdown()


def test_a_summary_that_hit_the_token_limit_is_an_error_not_a_half_summary():
    model, _, url = fake_model("It was going to say", finish="length")
    try:
        with pytest.raises(SummaryTruncated):
            summarize(url, [{"role": "user", "content": "hi"}], "Summarize.")
    finally:
        model.shutdown()


def test_an_empty_summary_is_an_error():
    model, _, url = fake_model("   ")
    try:
        with pytest.raises(SummaryTruncated):
            summarize(url, [{"role": "user", "content": "hi"}], "Summarize.")
    finally:
        model.shutdown()


def test_unconfigured_or_unreachable_servers_are_reported():
    with pytest.raises(SummaryUnavailable):
        summarize(None, [], "x")
    with pytest.raises(SummaryUnavailable):
        summarize("http://127.0.0.1:1", [{"role": "user", "content": "hi"}], "x")


def test_flatten():
    assert flatten("a") == "a" and flatten(None) == "" and flatten([{"type": "text", "text": "t"}]) == "t"


def call(url, body):
    request = urllib.request.Request(url, json.dumps(body).encode(), {"content-type": "application/json"})
    try:
        with urllib.request.urlopen(request) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def test_the_endpoint_returns_the_summary_and_maps_failures_to_status_codes():
    model, _, url = fake_model("Done.")
    server = make_server(Store(":memory:"), summary_url=url)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/api/summarize"
    try:
        status, body = call(base, {"messages": [{"role": "user", "content": "hi"}], "prompt": "Summarize."})
        assert status == 200 and body["summary"] == "Done."
        assert call(base, {"messages": "nope", "prompt": "x"})[0] == 400
        assert call(base, {"messages": []})[0] == 400
    finally:
        server.shutdown(); model.shutdown()
    none = make_server(Store(":memory:"))  # no summary server configured
    threading.Thread(target=none.serve_forever, daemon=True).start()
    try:
        assert call(f"http://127.0.0.1:{none.server_port}/api/summarize", {"messages": [], "prompt": "x"})[0] == 503
    finally:
        none.shutdown()


def test_the_summary_limit_is_big_enough_for_a_real_summary():
    model, seen, url = fake_model("A summary.")
    try:
        summarize(url, [{"role": "user", "content": "hi"}], "Summarize.")
        assert seen[0]["max_tokens"] >= 4096  # 1,500 ran out on real chats and the app fell back to the chat model
    finally:
        model.shutdown()


def test_fallback_to_the_chat_model_is_allowed_only_when_no_summary_model_exists(tmp_path):
    def post(server):
        req = urllib.request.Request(
            f"http://127.0.0.1:{server.server_port}/api/summarize",
            data=json.dumps({"messages": [{"role": "user", "content": "hi"}], "prompt": "Summarize."}).encode(),
            headers={"content-type": "application/json"},
        )
        with pytest.raises(urllib.error.HTTPError) as e:
            urllib.request.urlopen(req)
        return e.value.code, json.load(e.value)

    none_configured = make_server(Store(":memory:"))
    broken = make_server(Store(":memory:"), summary_url="http://127.0.0.1:9")  # nothing listens there
    for s in (none_configured, broken):
        threading.Thread(target=s.serve_forever, daemon=True).start()
    try:
        assert post(none_configured) == (503, {"error": "no summary server is configured (start the store with --summary-url)", "fallback": True})
        code, body = post(broken)
        assert code == 503 and body["fallback"] is False  # a model is set up and failed: no quiet switch
    finally:
        none_configured.shutdown(); broken.shutdown()
