"""GET /api/models/state: every state of "is there a chat model Margin can use?" (models_state.py, docs/plans/change-model.md 3.7).

Real folders (a throwaway home and data folder), a fake health answer shaped like model_retry.ModelRetry.answer(). The file search is the one run.sh makes."""

from __future__ import annotations

import json
import threading
import urllib.request
from collections.abc import Callable
from pathlib import Path

import pytest

from chatstore.models_state import ModelsState, find_chat_model, named_something
from chatstore.db import Store
from chatstore.server import make_server

CLOCK = [0.0]


def health(state: str, phase: str = "idle") -> Callable[[], dict]:
    return lambda: {"state": state, "error": "", "checkedAt": 0.0, "retry": {"phase": phase, "attempt": 0, "of": 3, "nextInSeconds": None}}


def gguf(path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"GGUF" + bytes(16))
    return path


class Mac:
    def __init__(self, tmp: Path) -> None:
        self.home, self.data = tmp / "home", tmp / "data"
        self.home.mkdir()
        self.data.mkdir()
        self.env = self.data / "server.env"

    def state(self, h: Callable[[], dict]) -> dict:
        CLOCK[0] += 100  # the file search is cached for a few seconds: each look is a fresh one
        return ModelsState(self.data, self.env, h, self.home, {}, clock=lambda: CLOCK[0]).state()


@pytest.fixture
def mac(tmp_path: Path) -> Mac:
    return Mac(tmp_path)


def test_ok_when_the_model_answers_whatever_the_files_say(mac: Mac) -> None:
    assert mac.state(health("ok"))["state"] == "ok"  # no file anywhere, but something answers (a model started by hand)


def test_loading_is_not_a_problem_yet(mac: Mac) -> None:
    assert mac.state(health("loading"))["state"] == "loading"


def test_no_model_when_there_is_no_file_anywhere_and_none_was_ever_chosen(mac: Mac) -> None:
    got = mac.state(health("down"))
    assert got["state"] == "no-model"
    assert got["words"] == "Margin has no model to chat with yet."
    assert got["gaveUp"] is False


def test_missing_file_when_the_named_file_is_gone_and_nothing_else_exists(mac: Mac) -> None:
    mac.env.write_text("CONTEXT=65536\nMODEL_FILE=gone.gguf\n")
    got = mac.state(health("down"))
    assert got["state"] == "missing-file"
    assert got["words"] == "The model file Margin used is gone."


def test_a_refused_model_file_line_still_counts_as_chosen_once(mac: Mac) -> None:
    mac.env.write_text("MODEL_FILE=../x.gguf\n")
    assert named_something(mac.env)
    assert mac.state(health("down"))["state"] == "missing-file"


def test_the_named_file_is_found_inside_models_and_a_link_to_the_persons_own_file_counts(mac: Mac) -> None:
    mine = gguf(mac.home / "Downloads" / "mine.gguf")
    (mac.data / "models").mkdir()
    (mac.data / "models" / "mine.gguf").symlink_to(mine)
    mac.env.write_text("MODEL_FILE=mine.gguf\n")
    assert mac.state(health("down"))["state"] == "down"  # a file exists: this is "down", not "no model"


def test_a_dangling_link_is_no_file(mac: Mac) -> None:
    (mac.data / "models").mkdir()
    (mac.data / "models" / "mine.gguf").symlink_to(mac.home / "deleted.gguf")
    mac.env.write_text("MODEL_FILE=mine.gguf\n")
    assert mac.state(health("down"))["state"] == "missing-file"


def test_another_gguf_elsewhere_means_a_model_can_still_start(mac: Mac) -> None:
    mac.env.write_text("MODEL_FILE=gone.gguf\n")
    gguf(mac.home / ".lmstudio" / "models" / "x" / "other.gguf")
    assert mac.state(health("down"))["state"] == "down"  # run.sh loads that one; the page is not told to set up a model


@pytest.mark.parametrize("extra", ["mmproj-x.gguf", "mtp-x.gguf", "x-draft.gguf", "big-00002-of-00003.gguf"])
def test_vision_drafter_and_later_shards_are_never_the_chat_model(mac: Mac, extra: str) -> None:
    gguf(mac.data / "models" / extra)
    assert find_chat_model(mac.data, mac.env, mac.home, {}) is None


def test_a_file_that_is_not_a_model_does_not_count(mac: Mac) -> None:
    (mac.data / "models").mkdir()
    (mac.data / "models" / "junk.gguf").write_bytes(b"not a model")
    assert mac.state(health("down"))["state"] == "no-model"


def test_failing_keeps_the_existing_home_line(mac: Mac) -> None:
    gguf(mac.data / "models" / "a.gguf")
    got = mac.state(health("failing", "retrying"))
    assert got["state"] == "failing" and got["words"] == ""


def test_down_carries_the_sentence_and_the_countdown_but_the_store_never_decides_to_show_it(mac: Mac) -> None:
    """Whether "will not start" is SHOWN belongs to the desktop watchdog (a model stopped on purpose also counts down). The store reports `down` and its own
    retry countdown as information; ui/apps/chat/tests/unit/models-state.test.ts proves the page needs the desktop's word as well."""
    gguf(mac.data / "models" / "a.gguf")
    trying = mac.state(health("down", "retrying"))
    assert trying["state"] == "down" and trying["gaveUp"] is False
    gave_up = mac.state(health("down", "gave_up"))
    assert gave_up["state"] == "down" and gave_up["gaveUp"] is True
    assert gave_up["words"] == "The chat model will not start."


def test_the_file_search_is_cached_for_a_few_seconds(mac: Mac) -> None:
    now = [0.0]
    st = ModelsState(mac.data, mac.env, health("down"), mac.home, {}, clock=lambda: now[0])
    assert st.state()["state"] == "no-model"
    gguf(mac.data / "models" / "a.gguf")
    assert st.state()["state"] == "no-model"  # still the answer from a moment ago
    now[0] = 10.0
    assert st.state()["state"] == "down"


def test_the_route_answers_for_each_state(tmp_path: Path) -> None:
    from chatstore.model_gate import ModelGate

    gate = ModelGate("http://127.0.0.1:9")  # nothing listens: the model is "down"
    server = make_server(Store(":memory:"), gate=gate, data_root=tmp_path / "data", home=tmp_path / "home", tree_background=False)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/models/state") as r:
            body = json.load(r)
    finally:
        server.shutdown()
    assert set(body) == {"retry", "state", "words", "gaveUp"}
    assert body["state"] in ("no-model", "missing-file", "down")
