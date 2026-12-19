"""C-23 slice 2: POST /api/summarize with background:true, real cancel, and the small model lane (summarize_routes.py, small_lane.py, summary_call.py)."""

import json
import socket
import threading
import time
from pathlib import Path

from providers_rig import fake_claude, make
from test_summarize import fake_model

from chatstore import summarize
from chatstore.db import Store
from chatstore.server import make_server
from summarize_rig import ASK, SlowModel, in_thread, post, token_of


def serve(**options):
    server = make_server(Store(":memory:"), allowed_origins={"http://app.local"}, **options)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def test_the_store_closes_the_small_models_call_within_two_seconds_when_the_app_hangs_up():
    model = SlowModel(pieces=200)  # 20 s if nobody stops it
    server = serve(summary_url=model.url)
    try:
        sock = socket.create_connection(("127.0.0.1", server.server_port))
        raw = json.dumps(ASK).encode()
        sock.sendall(b"POST /api/summarize HTTP/1.1\r\nHost: 127.0.0.1\r\ncontent-type: application/json\r\ncontent-length: %d\r\n\r\n" % len(raw) + raw)
        assert model.started.wait(5)
        hung_up = time.monotonic()
        sock.close()
        deadline = hung_up + 2
        while model.closed_at is None and time.monotonic() < deadline:
            time.sleep(0.05)
        assert model.closed_at is not None and model.closed_at - hung_up < 2
    finally:
        server.shutdown()


def test_a_foreground_summary_made_while_a_draft_runs_cancels_the_draft_and_is_answered_in_about_its_own_time():
    slow = SlowModel(pieces=300)
    server = serve(summary_url=slow.url)
    token = token_of(server)
    try:
        draft, drafted = in_thread(lambda: post(server, {**ASK, "background": True}, token))
        assert slow.started.wait(5)
        slow.pieces = 3  # the next call (the foreground one) answers fast
        started = time.monotonic()
        status, body = post(server, ASK)
        took = time.monotonic() - started
        draft.join(5)
        assert status == 200 and body["summary"].startswith("w0") and took < 3
        assert drafted[0][0] == 409 and drafted[0][1]["reason"] == "cancelled"
        deadline = time.monotonic() + 2  # the fake notices the close only when its next write fails
        while slow.closed_at is None and time.monotonic() < deadline:
            time.sleep(0.05)
        assert slow.closed_at is not None  # the store closed the draft's call itself
    finally:
        server.shutdown()


def test_a_background_draft_is_refused_with_409_when_the_chosen_writer_is_not_the_small_local_model_and_no_provider_runs(tmp_path: Path):
    providers = make(tmp_path, claude=fake_claude(tmp_path, reply="a summary"))
    providers.choose("claude", "sonnet", allow_external=True)
    model = SlowModel(pieces=1)
    server = serve(summary_url=model.url, providers=providers)
    token = token_of(server)
    try:
        status, body = post(server, {**ASK, "background": True}, token)
        assert status == 409 and body["reason"] == "not-local" and model.calls == 0
        assert not (tmp_path / "claude.stdin").exists() and not (tmp_path / "claude.args").exists()  # Claude was never started
        assert post(server, ASK)[0] == 200 and (tmp_path / "claude.stdin").exists()  # the same writer still serves a call the person made
    finally:
        server.shutdown()


def test_a_background_draft_is_refused_when_no_small_model_is_set_up():
    server = serve()
    token = token_of(server)
    try:
        status, body = post(server, {**ASK, "background": True}, token)
        assert status == 409 and body["reason"] == "no-small-model"
    finally:
        server.shutdown()


def test_a_background_draft_needs_the_page_token():
    model = SlowModel(pieces=1)
    server = serve(summary_url=model.url)
    try:
        assert post(server, {**ASK, "background": True})[0] == 403
        assert post(server, {**ASK, "background": True}, "wrong")[0] == 403
        assert model.calls == 0
    finally:
        server.shutdown()


def test_a_second_draft_while_one_runs_is_told_busy_and_a_draft_that_finishes_is_the_summary():
    model = SlowModel(pieces=8)
    server = serve(summary_url=model.url)
    token = token_of(server)
    try:
        first, answers = in_thread(lambda: post(server, {**ASK, "background": True}, token))
        assert model.started.wait(5)
        status, body = post(server, {**ASK, "background": True}, token)
        first.join(10)
        assert status == 409 and body["reason"] == "busy"
        assert answers[0][0] == 200 and answers[0][1]["summary"].startswith("w0 w1") and answers[0][1]["prompt_tokens"] == 7
    finally:
        server.shutdown()


def test_a_call_without_the_flag_behaves_as_before_and_needs_no_token():
    model = SlowModel(pieces=2)
    server = serve(summary_url=model.url)
    try:
        status, body = post(server, ASK)
        assert status == 200 and body["summary"] == "w0 w1" and body["model"] == "gemma.gguf"
    finally:
        server.shutdown()


def test_a_draft_that_is_cut_off_twice_is_a_502_and_is_not_counted_as_a_fallback_but_a_persons_summary_still_is():
    model, _, url = fake_model("It was going to say", finish="length")
    server = serve(summary_url=url)
    token = token_of(server)
    before = summarize.PATH_COUNTS["fallback"]
    try:
        assert post(server, {**ASK, "background": True}, token)[0] == 502
        assert summarize.PATH_COUNTS["fallback"] == before  # a draft never falls back to the chat model, so there is nothing to count
        assert post(server, ASK)[0] == 502
        assert summarize.PATH_COUNTS["fallback"] == before + 1
    finally:
        server.shutdown()
        model.shutdown()


def test_a_persons_summary_waiting_behind_another_whose_page_hangs_up_ends_without_loading_the_model():
    slow = SlowModel(pieces=40)
    server = serve(summary_url=slow.url)
    try:
        first, firsts = in_thread(lambda: post(server, ASK))  # a person's own summary: it holds the lane and is never cancelled by another
        assert slow.started.wait(5)
        sock = socket.create_connection(("127.0.0.1", server.server_port))
        raw = json.dumps(ASK).encode()
        sock.sendall(b"POST /api/summarize HTTP/1.1\r\nHost: 127.0.0.1\r\ncontent-type: application/json\r\ncontent-length: %d\r\n\r\n" % len(raw) + raw)
        time.sleep(0.5)  # it is now waiting for the lane
        sock.close()
        first.join(15)
        assert firsts[0][0] == 200
        time.sleep(0.5)
        assert slow.calls == 1  # the second never reached the model
    finally:
        server.shutdown()
