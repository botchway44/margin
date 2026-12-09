import json
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from chatstore.db import Store
from chatstore.server import make_server
from chatstore.summarize import SummaryTruncated, SummaryUnavailable, flatten, summarize


def fake_model(reply: str, finish: str = "stop", script: list[tuple[str, str]] | None = None):
    """A stand-in for the small model's server. Records the request it received.
    `script` is a list of (reply, finish_reason), one per request; the last one repeats."""
    seen: list[dict] = []

    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            seen.append(json.loads(self.rfile.read(int(self.headers["content-length"]))))
            this_reply, this_finish = (script[min(len(seen), len(script)) - 1] if script else (reply, finish))
            body = json.dumps(
                {"model": "/models/gemma.gguf", "usage": {"prompt_tokens": 42},
                 "choices": [{"message": {"content": this_reply}, "finish_reason": this_finish}]}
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


def test_a_summary_that_hit_the_token_limit_twice_is_an_error_not_a_half_summary():
    model, seen, url = fake_model("It was going to say", finish="length")
    try:
        with pytest.raises(SummaryTruncated):
            summarize(url, [{"role": "user", "content": "hi"}], "Summarize.")
        assert len(seen) == 2  # one retry, then give up
    finally:
        model.shutdown()


def test_a_truncated_summary_is_retried_once_with_a_be_brief_instruction(caplog):
    model, seen, url = fake_model("", script=[("It was going to say", "length"), ("A short, complete summary.", "stop")])
    try:
        with caplog.at_level("WARNING", logger="chatstore.summarize"):
            result = summarize(url, [{"role": "user", "content": "hi"}], "Summarize.")
        assert result.text == "A short, complete summary."
        assert len(seen) == 2
        first, second = seen[0]["messages"][-1]["content"], seen[1]["messages"][-1]["content"]
        assert first == "Summarize."
        assert second.startswith("Summarize.") and "brief" in second.lower() and "keep every name and number" in second.lower()
        assert any("ran out of tokens" in r.message and "retry" in r.message for r in caplog.records)
    finally:
        model.shutdown()


def test_giving_up_after_the_retry_says_so_plainly_in_the_log(caplog):
    model, _, url = fake_model("cut", finish="length")
    try:
        with caplog.at_level("WARNING", logger="chatstore.summarize"), pytest.raises(SummaryTruncated):
            summarize(url, [{"role": "user", "content": "hi"}], "Summarize.")
        assert any("falling back" in r.message.lower() for r in caplog.records)
    finally:
        model.shutdown()


def test_the_limit_comes_from_the_input_size_and_the_models_window():
    from chatstore.summarize import SUMMARY_CONTEXT, output_limit
    small, medium, huge = output_limit(500), output_limit(12_000), output_limit(SUMMARY_CONTEXT - 100)
    assert small >= 4096                      # never below what a real summary needs
    assert medium >= small                    # more to say when there is more input
    assert huge < small                       # but never more than the window leaves room for
    assert 12_000 + medium <= SUMMARY_CONTEXT and huge >= 1024
    assert output_limit(SUMMARY_CONTEXT * 2) == 1024  # absurd input: the floor, the model will report the overflow


def test_the_request_asks_for_the_derived_limit_and_an_explicit_limit_wins():
    model, seen, url = fake_model("ok")
    try:
        summarize(url, [{"role": "user", "content": "x" * 30_000}], "Summarize.")
        derived = seen[0]["max_tokens"]
        assert derived == output_limit_for(30_000 + len("Summarize."))
        summarize(url, [{"role": "user", "content": "hi"}], "Summarize.", max_tokens=300)
        assert seen[1]["max_tokens"] == 300
    finally:
        model.shutdown()


def output_limit_for(chars: int) -> int:
    from chatstore.summarize import estimate_tokens, output_limit
    return output_limit(estimate_tokens(chars))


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


def test_the_path_that_ran_is_reported_and_counted():
    from chatstore.summarize import PATH_COUNTS
    before = dict(PATH_COUNTS)
    model, _, url = fake_model("", script=[("ok", "stop")])
    try:
        assert summarize(url, [{"role": "user", "content": "hi"}], "S.").path == "small-ok"
    finally:
        model.shutdown()
    model, _, url = fake_model("", script=[("cut", "length"), ("done", "stop")])
    try:
        assert summarize(url, [{"role": "user", "content": "hi"}], "S.").path == "small-retry"
    finally:
        model.shutdown()
    assert PATH_COUNTS["small-ok"] == before["small-ok"] + 1 and PATH_COUNTS["small-retry"] == before["small-retry"] + 1


def test_the_summary_server_window_is_the_one_the_limit_assumes():
    from chatstore.ondemand import summary_server_args
    from chatstore.summarize import SUMMARY_CONTEXT
    args = summary_server_args({})
    assert args[args.index("-c") + 1] == str(SUMMARY_CONTEXT)
