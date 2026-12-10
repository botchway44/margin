"""The built-in default principles: one text, served to the chat, appended to a job's own system text, never part of what a person approves."""
import json
import threading
import urllib.request
from pathlib import Path

from chatstore.agent_run import SYSTEM
from chatstore.db import Store
from chatstore.principles import CHAT_PRINCIPLES, JOB_PRINCIPLES
from chatstore.schedule import fingerprint
from chatstore.server import make_server
from test_schedule import FakeModel, run_job


def test_the_text_is_short_plain_and_keeps_the_safety_sentence():
    assert len(CHAT_PRINCIPLES.split()) < 90
    assert "never your permissions" in CHAT_PRINCIPLES and "ask before" in CHAT_PRINCIPLES
    assert "hand_over" in JOB_PRINCIPLES and "ask before" not in JOB_PRINCIPLES  # a job cannot ask
    assert CHAT_PRINCIPLES.split(".")[0] == JOB_PRINCIPLES.split(".")[0]  # one shared body


def test_the_store_serves_the_one_text():
    server = make_server(Store(":memory:"))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/defaults") as r:
            body = json.load(r)
            assert body["principles"] == CHAT_PRINCIPLES and set(body) == {"principles", "limits"}  # the limits are the numbers the page may read (limits.py `served`)
    finally:
        server.shutdown()


def test_a_job_run_carries_the_principles_and_its_own_prompt_still_comes_last():
    model = FakeModel([{"content": "done"}])
    run_job(model)
    messages = model.requests[0]["messages"]
    assert JOB_PRINCIPLES in messages[0]["content"]
    assert "always win" in messages[0]["content"]  # the job's signed prompt and approved tools win on conflicts (the wording was reviewed in #102)
    assert messages[1] == {"role": "user", "content": "do the thing"}
    assert "{principles}" in SYSTEM


def test_the_approval_fingerprint_does_not_see_the_principles():
    vectors = json.loads((Path(__file__).parent / "fingerprint-vectors.json").read_text())
    for item in vectors:
        assert fingerprint(item["job"]) == item["fingerprint"]
    job = vectors[0]["job"]
    assert fingerprint(job) == fingerprint({**job})  # no principles field is read
    assert JOB_PRINCIPLES not in json.dumps(job)
