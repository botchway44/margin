"""C-23 slice 2, plan 3.10: the small model lane is really wired into the notebook route and the "Learn from my chats" job. These go through the real route and the real
writer with a slow fake llama-server, so a fake that raises "busy" itself cannot hide a missing lane: the lane is the only thing that can say busy here."""

from __future__ import annotations

import http.client
import json
import threading
import time
from pathlib import Path

from test_me_consolidate import A_GOAL, World
from test_notebook import _turns
from test_summarize_background import ASK, SlowModel, in_thread, post, token_of

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.me_consolidate import MeConsolidation
from chatstore.node_writer import local_of, make_writer
from chatstore.notebook import Notebook
from chatstore.server import make_server
from chatstore.small_lane import SmallLane


def serve(tmp_path: Path, model: SlowModel, lane: SmallLane, conv: str = "c-1"):
    notebook = Notebook(ChatDirs.at(tmp_path / "nb"))
    notebook.sync(conv, _turns(("one", "a"), ("two", "b"), ("three", "c"), ("four", "d")))  # three pages wait for a summary
    server = make_server(Store(":memory:"), allowed_origins={"http://app.local"}, notebook=notebook, model_idle=lambda: True, summary_url=model.url, small_lane=lane)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def summarize_notebook(server, conv: str = "c-1") -> tuple[int, dict]:
    conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=30)
    conn.request("POST", "/api/notebook/summarize", json.dumps({"conv": conv}), {"content-type": "application/json"})
    reply = conn.getresponse()
    return reply.status, json.loads(reply.read())


def learn_job(world: World, lane: SmallLane, url: str) -> MeConsolidation:
    return MeConsolidation(world.dirs, world.conversations, lane.when_free(lambda: True), lambda: make_writer(None, local_of(None, url, lane)), None, lambda c: True, world.owner,
                           wait_seconds=0.3)


def wait_until(check, seconds: float = 2) -> bool:
    end = time.monotonic() + seconds
    while not check() and time.monotonic() < end:
        time.sleep(0.05)
    return check()


def test_two_notebook_jobs_share_the_one_lane_the_second_is_told_busy_by_the_lane_and_the_model_is_called_once_at_a_time(tmp_path: Path):
    model = SlowModel(pieces=8)
    server = serve(tmp_path, model, SmallLane())
    try:
        first, answers = in_thread(lambda: summarize_notebook(server))
        assert model.started.wait(5)
        status, body = summarize_notebook(server)  # while the first holds the model
        assert status == 200 and body["busy"] is True and body["summarized"] == 0 and body["failed"] is False and model.calls == 1
        first.join(15)
        assert answers[0][1]["summarized"] == 3 and answers[0][1]["failed"] is False
        assert summarize_notebook(server)[1].get("busy") is None  # the lane was let go: the next job is not told busy
    finally:
        server.shutdown()


def test_a_persons_summary_cancels_a_running_notebook_job_and_is_answered_in_about_its_own_time(tmp_path: Path):
    model = SlowModel(pieces=300)
    server = serve(tmp_path, model, SmallLane())
    token = token_of(server)
    try:
        job, answers = in_thread(lambda: summarize_notebook(server))
        assert model.started.wait(5)
        model.pieces = 3
        started = time.monotonic()
        status, body = post(server, ASK, token)
        took = time.monotonic() - started
        job.join(5)
        assert status == 200 and body["summary"].startswith("w0") and took < 3
        assert answers and answers[0][1]["summarized"] == 0 and answers[0][1]["failed"] is True  # stopped, nothing kept; the page is tried again next time
        assert wait_until(lambda: model.closed_at is not None)  # the store closed the notebook job's call itself
    finally:
        server.shutdown()


def test_a_learn_from_my_chats_run_and_a_notebook_job_share_the_lane_and_the_run_ends_busy_while_the_notebook_job_holds_it(tmp_path: Path):
    model = SlowModel(pieces=15)
    lane = SmallLane()
    server = serve(tmp_path, model, lane)
    world = World(tmp_path / "w")
    world.chat("c-a", notes=A_GOAL)
    try:
        job, _ = in_thread(lambda: summarize_notebook(server))
        assert model.started.wait(5)
        outcome = learn_job(world, lane, model.url).run()
        assert outcome.status == "busy" and model.calls == 1  # the lane held it back; the model never saw the second job
        job.join(15)
    finally:
        server.shutdown()


def test_a_persons_summary_cancels_a_running_learn_from_my_chats_call(tmp_path: Path):
    model = SlowModel(pieces=300)
    lane = SmallLane()
    server = serve(tmp_path, model, lane)
    token = token_of(server)
    world = World(tmp_path / "w")
    world.chat("c-a", notes=A_GOAL)
    try:
        run, outcomes = in_thread(lambda: learn_job(world, lane, model.url).run())
        assert model.started.wait(5)
        model.pieces = 3
        started = time.monotonic()
        status, body = post(server, ASK, token)
        took = time.monotonic() - started
        run.join(5)
        assert status == 200 and body["summary"].startswith("w0") and took < 3
        assert outcomes and outcomes[0].status != "ok"  # its call was stopped: nothing was written from it
        assert wait_until(lambda: model.closed_at is not None)
    finally:
        server.shutdown()
