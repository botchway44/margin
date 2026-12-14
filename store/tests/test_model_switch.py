"""Switch the chat model safely (C-333 S4, docs/plans/change-model.md 3.6): refusals, the saved way back, commit, rollback, a crash in the middle, the routes and their tokens.

The model files are tiny fakes; sizes that matter for the fit rule are written into models.json (an `own` entry has no checksum to compare them with).
No test touches ~/.margin: every data folder is a temp one.
"""

from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest

from chatstore import model_catalog, model_env, model_switch, model_switch_routes, models_routes, sourcelog
from chatstore.bridge import SignedInBrowser
from chatstore.db import Store
from chatstore.model_gate import ModelGate
from chatstore.model_switch import ModelSwitch, SwitchRefused
from chatstore.models_installed import Manifest, make_entry, part
from chatstore.server import make_server

GIB = 1024**3
PAIR = "p" * 24
ORIGIN = "http://app.local"
ENV_TEXT = "CONTEXT=65536\r\nFOO=bar\n# a note\nMODEL_FILE=old.gguf\nMTP_FILE=mtp-old.gguf\nMMPROJ_FILE=mmproj-old.gguf\nSUMMARY_FILE=sum.gguf\n"


def gguf(path: Path, body: bytes = b"GGUF-fake") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)
    return path


class World:
    """A data folder with an old model (found, with a drafter and a vision file) running, and a few installed models to switch to."""

    def __init__(self, data: Path) -> None:
        self.data = data
        self.models = data / "models"
        self.env = data / "server.env"
        for name in ("old.gguf", "mtp-old.gguf", "mmproj-old.gguf", "new.gguf", "mtp-new.gguf", "plain.gguf", "mine.gguf", "raw.gguf", "huge.gguf", "tight.gguf"):
            gguf(self.models / name)
        self.env.write_bytes(ENV_TEXT.encode())
        self.manifest = Manifest(data, self.env)
        self.add("old", "Old model", "found", ["old.gguf"], drafter="mtp-old.gguf", vision="mmproj-old.gguf")
        self.add("new", "New model", "catalog", ["new.gguf"], drafter="mtp-new.gguf", verified=True)
        self.add("plain", "Plain model", "catalog", ["plain.gguf"], verified=True)
        self.add("mine", "Mine", "own", ["mine.gguf"])
        self.add("raw", "Raw model", "catalog", ["raw.gguf"], verified=False)
        self.add("huge", "Huge model", "own", ["huge.gguf"], size=40_000_000_000)
        self.add("tight", "Tight model", "own", ["tight.gguf"], size=33_000_000_000)
        self.running("old.gguf")

    def add(self, ident: str, label: str, source: str, files: list[str], drafter: str | None = None, vision: str | None = None, verified: bool = False, size: int | None = None) -> None:
        entry = make_entry(ident, label, source, self.models, files, part(self.models, drafter, "d" * 64 if verified else None) if drafter else None,
                           part(self.models, vision, "v" * 64 if verified else None) if vision else None, verified)
        if size is not None:
            entry["bytes"] = size
        self.manifest.upsert(entry)

    def running(self, model: str) -> None:
        (self.data / "active-model.json").write_text(json.dumps({"model": str(self.models / model), "drafter": None, "vision": None}))

    def switch(self, jobs_running: Callable[[], list[str]] = lambda: [], downloading: Callable[[], bool] = lambda: False, ram: Callable[[], float | None] = lambda: 48.0 * GIB,
               free_disk: Callable[[Path], float | None] = lambda _p: 500e9) -> ModelSwitch:
        return ModelSwitch(self.data, self.env, jobs_running=jobs_running, downloading=downloading, ram=ram, free_disk=free_disk, clock=lambda: 1000.0)

    def keys(self) -> dict[str, str]:
        return model_env.read_bound(self.env)


@pytest.fixture
def world(tmp_path: Path) -> World:
    return World(tmp_path)


@pytest.fixture
def logs(tmp_path: Path) -> Iterator[Path]:
    folder = tmp_path / "logs"
    folder.mkdir()
    sourcelog.configure(folder)
    yield folder
    sourcelog.configure(None)


def refused(switch: ModelSwitch, model_id: object) -> SwitchRefused:
    with pytest.raises(SwitchRefused) as info:
        switch.prepare(model_id)
    return info.value


def same_but_key_order(a: bytes, b: bytes) -> bool:
    """Every line the same, every other-key line in the same place. Only a bound key may move (a key removed by the new model and added back goes to the end: run.sh reads the first line of a key)."""
    other = lambda raw: [ln for ln in raw.splitlines(keepends=True) if ln.split(b"=", 1)[0].decode() not in model_env.KEYS]  # noqa: E731
    return other(a) == other(b) and sorted(a.splitlines(keepends=True)) == sorted(b.splitlines(keepends=True))


def untouched(world: World, before: bytes) -> None:
    assert world.env.read_bytes() == before, "a refused switch must not change server.env"
    assert not (world.data / "switch.json").exists(), "a refused switch must not leave a record"


# ---- refusals: nothing is touched --------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("model_id", ["nope", "", None, 7, ["new"]])
def test_an_unknown_id_is_refused_and_nothing_changes(world: World, model_id: object) -> None:
    before = world.env.read_bytes()
    error = refused(world.switch(), model_id)
    assert error.status == 400 and "does not have that model" in error.words
    untouched(world, before)


def test_a_catalog_model_that_was_not_verified_is_refused(world: World) -> None:
    before = world.env.read_bytes()
    error = refused(world.switch(), "raw")
    assert error.status == 400 and "has not been checked" in error.words
    untouched(world, before)


def test_the_model_already_in_use_is_refused(world: World) -> None:
    before = world.env.read_bytes()
    error = refused(world.switch(), "old")
    assert error.status == 409 and "already the model Margin is using" in error.words
    untouched(world, before)


def test_a_model_that_is_too_big_for_this_mac_is_refused_with_the_sentence(world: World) -> None:
    before = world.env.read_bytes()
    error = refused(world.switch(), "huge")
    assert error.status == 400 and error.words == "Huge model needs more memory than this Mac has, so Margin did not switch."
    untouched(world, before)


@pytest.mark.parametrize("ram", [None, 0.0, float("nan"), -5.0, float("inf")])
def test_an_unreadable_memory_reading_is_refused_never_guessed(world: World, ram: float | None) -> None:
    before = world.env.read_bytes()
    error = refused(world.switch(ram=lambda: ram), "new")
    assert error.status == 400 and error.words == model_catalog.UNREADABLE_WORDS
    untouched(world, before)


def test_no_room_on_the_disk_is_refused(world: World) -> None:
    before = world.env.read_bytes()
    error = refused(world.switch(free_disk=lambda _p: 1_000_000_000.0), "new")
    assert error.status == 400 and "not enough free disk space" in error.words and "1.0 GB" in error.words
    untouched(world, before)
    assert refused(world.switch(free_disk=lambda _p: None), "new").words == model_catalog.UNREADABLE_WORDS


def test_a_download_in_progress_refuses_with_409(world: World) -> None:
    before = world.env.read_bytes()
    error = refused(world.switch(downloading=lambda: True), "new")
    assert error.status == 409 and "downloading" in error.words
    untouched(world, before)


def test_a_scheduled_task_running_refuses_with_409(world: World) -> None:
    before = world.env.read_bytes()
    error = refused(world.switch(jobs_running=lambda: ["job-1"]), "new")
    assert error.status == 409 and error.words == "A scheduled task is using the model. Try again when it finishes."
    untouched(world, before)


def test_a_missing_file_a_wrong_size_or_a_non_model_is_refused(world: World) -> None:
    before = world.env.read_bytes()
    (world.models / "new.gguf").unlink()
    assert "missing" in refused(world.switch(), "new").words
    gguf(world.models / "new.gguf", b"GGUF-fake-but-longer")  # a catalog file that is not the size it was verified at
    assert "not the size" in refused(world.switch(), "new").words
    gguf(world.models / "mine.gguf", b"not a model")
    assert "not a model file" in refused(world.switch(), "mine").words
    untouched(world, before)


def test_there_must_be_a_way_back(world: World) -> None:
    (world.data / "active-model.json").unlink()
    world.env.write_text("CONTEXT=65536\n")  # no MODEL_FILE and nothing recorded as running
    before = world.env.read_bytes()
    error = refused(world.switch(), "new")
    assert error.status == 409 and "cannot go back" in error.words
    untouched(world, before)
    world.env.write_text("MODEL_FILE=gone.gguf\n")  # the current model's file is missing: the new one is not tried either
    assert "missing" in refused(world.switch(), "new").words


# ---- the switch itself --------------------------------------------------------------------------------------------------------------

def test_prepare_saves_the_way_back_then_writes_all_three_keys_and_keeps_every_other_line(world: World) -> None:
    view = world.switch().prepare("new")
    assert view["state"] == "pending" and view["band"] == "good" and view["warning"] == ""
    assert world.keys() == {"MODEL_FILE": "new.gguf", "MTP_FILE": "mtp-new.gguf"}  # the new model has no vision file: the old one's is REMOVED, not left behind
    text = world.env.read_bytes().decode()  # bytes: read_text would hide the CRLF
    assert text.startswith("CONTEXT=65536\r\nFOO=bar\n# a note\n") and "SUMMARY_FILE=sum.gguf\n" in text  # unknown keys, the comment and the CRLF line are kept
    record = json.loads((world.data / "switch.json").read_text())
    assert record["state"] == "pending"
    assert record["from"]["keys"] == {"MODEL_FILE": "old.gguf", "MTP_FILE": "mtp-old.gguf", "MMPROJ_FILE": "mmproj-old.gguf"}
    assert record["to"]["keys"] == {"MODEL_FILE": "new.gguf", "MTP_FILE": "mtp-new.gguf"}


def test_a_target_with_no_drafter_turns_the_drafter_off_cleanly(world: World) -> None:
    world.switch().prepare("plain")
    assert world.keys() == {"MODEL_FILE": "plain.gguf"}
    assert "MTP_FILE" not in world.env.read_text() and "MMPROJ_FILE" not in world.env.read_text()


def test_a_tight_fit_is_allowed_with_the_warning_wording(world: World) -> None:
    view = world.switch().prepare("tight")  # 33 GB on a 48 GiB Mac: the owner's own case
    assert view["band"] == "tight" and view["warning"] == "Tight: replies may be slow"
    assert world.keys()["MODEL_FILE"] == "tight.gguf"


def test_a_drafter_file_that_is_gone_is_left_out_not_a_reason_to_refuse(world: World, logs: Path) -> None:
    (world.models / "mtp-new.gguf").unlink()
    world.switch().prepare("new")
    assert world.keys() == {"MODEL_FILE": "new.gguf"}
    assert "extra_missing" in (logs / "models.log").read_text()


def test_a_downloaded_drafter_that_was_never_checked_or_changed_size_is_left_out(world: World, logs: Path) -> None:
    gguf(world.models / "unchecked.gguf")
    world.add("unchecked", "Unchecked drafter", "catalog", ["unchecked.gguf"], verified=True)
    entry = next(e for e in world.manifest.entries() if e["id"] == "unchecked")
    entry["drafter"] = part(world.models, "mtp-new.gguf")  # no sha256: never checked
    world.manifest.upsert(entry)
    world.switch().prepare("unchecked")
    assert world.keys() == {"MODEL_FILE": "unchecked.gguf"}
    assert "extra_unchecked" in (logs / "models.log").read_text()


def test_the_memory_check_does_not_count_the_drafter_and_vision_bytes_again(world: World) -> None:
    """One fit rule everywhere (docs/plans/change-model.md 3.4): the model's own bytes plus the 2,000,000,000-byte allowance, which already stands for the drafter, the
    vision file and the context cache. Adding their bytes on top double-counted them, so a model the catalog and the download guard call Tight (the owner's Qwen4 35B on
    48 GiB, with its drafter) was refused here as too big."""
    with open(world.models / "mtp-new.gguf", "wb") as handle:
        handle.truncate(3_000_000_000)  # sparse: a 3 GB drafter that takes no disk
    entry = next(e for e in world.manifest.entries() if e["id"] == "new")
    entry["drafter"] = part(world.models, "mtp-new.gguf", "d" * 64)
    world.manifest.upsert(entry)
    view = world.switch(ram=lambda: 5.0 * GIB).prepare("new")  # the model alone is tiny: it fits, whatever its drafter weighs
    assert view["state"] == "pending" and view["band"] == "good"


def test_commit_finishes_and_a_second_commit_is_refused(world: World) -> None:
    switch = world.switch()
    switch.prepare("new")
    view = switch.commit()
    assert view["state"] == "done" and view["sentence"] == "Margin is now using New model." and not switch.pending()
    assert world.keys()["MODEL_FILE"] == "new.gguf"
    with pytest.raises(SwitchRefused):
        switch.commit()
    with pytest.raises(SwitchRefused) as info:
        switch.rollback("failing")
    assert "already finished" in info.value.words


def test_commit_is_refused_when_the_setting_changed_underneath(world: World) -> None:
    switch = world.switch()
    switch.prepare("new")
    model_env.bind(world.env, "plain.gguf")  # someone else saved a different model
    with pytest.raises(SwitchRefused) as info:
        switch.commit()
    assert info.value.status == 409 and switch.pending()


def test_commit_with_nothing_pending_is_refused(world: World) -> None:
    with pytest.raises(SwitchRefused):
        world.switch().commit()


def test_rollback_restores_exactly_the_old_keys_and_says_what_happened(world: World) -> None:
    before = world.env.read_bytes()
    switch = world.switch()
    switch.prepare("new")
    assert world.env.read_bytes() != before
    view = switch.rollback("never-answered")
    assert same_but_key_order(world.env.read_bytes(), before)  # every key back, and every other line byte for byte (CRLF included)
    assert view["state"] == "rolled-back" and view["reason"] == "never-answered" and view["seen"] is False
    assert view["sentence"] == "New model did not start, so Margin went back to Old model. It did not answer in time."
    assert not switch.pending()
    assert switch.rollback("failing")["state"] == "rolled-back"  # twice is fine
    assert same_but_key_order(world.env.read_bytes(), before)


def test_rollback_when_the_old_model_had_no_drafter_removes_the_new_models_drafter(world: World) -> None:
    world.env.write_text("MODEL_FILE=old.gguf\nCONTEXT=1\n")
    switch = world.switch()
    switch.prepare("new")
    assert "MTP_FILE" in world.env.read_text()
    switch.rollback("exited")
    assert world.keys() == {"MODEL_FILE": "old.gguf"} and "MTP_FILE" not in world.env.read_text() and "CONTEXT=1\n" in world.env.read_text()


def test_a_model_found_without_a_model_file_key_is_pinned_so_the_way_back_never_depends_on_sorting(world: World) -> None:
    world.env.write_text("CONTEXT=65536\n")  # the owner's legacy layout: run.sh found the model by itself
    world.running("old.gguf")
    switch = world.switch()
    switch.prepare("plain")
    record = json.loads((world.data / "switch.json").read_text())
    assert record["from"]["keys"] == {"MODEL_FILE": "old.gguf", "MTP_FILE": "mtp-old.gguf", "MMPROJ_FILE": "mmproj-old.gguf"}
    switch.rollback("exited")
    assert world.keys() == record["from"]["keys"]  # the exact old files, not "whatever sorts first"


def test_an_unknown_reason_becomes_other_and_no_free_text_reaches_the_sentence(world: World) -> None:
    switch = world.switch()
    switch.prepare("new")
    view = switch.rollback("/data/someone/secret.gguf could not be read")
    assert view["reason"] == "other" and "/data" not in json.dumps(view)


def test_ack_marks_the_outcome_seen_once(world: World) -> None:
    switch = world.switch()
    switch.prepare("new")
    switch.rollback("failing")
    view = switch.ack()
    assert view is not None and view["seen"] is True
    assert (switch.ack() or {})["seen"] is True


def test_a_second_switch_while_one_is_pending_is_409(world: World) -> None:
    switch = world.switch()
    switch.prepare("new")
    error = refused(switch, "plain")
    assert error.status == 409 and error.words == "Margin is already changing the model."
    assert world.keys()["MODEL_FILE"] == "new.gguf"  # the first one is untouched


def test_two_switches_started_at_once_let_exactly_one_through(world: World) -> None:
    outcomes: list[str] = []
    start = threading.Barrier(2)

    def go(target: str) -> None:
        start.wait()
        try:
            world.switch().prepare(target)
            outcomes.append("ok")
        except SwitchRefused as error:
            outcomes.append(str(error.status))

    threads = [threading.Thread(target=go, args=(t,)) for t in ("new", "plain")]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(outcomes) == ["409", "ok"]


def test_a_failed_write_of_server_env_leaves_no_record_and_the_old_setting(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    before = world.env.read_bytes()

    def boom(*_a: object, **_k: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(model_env, "restore_locked", boom)
    error = refused(world.switch(), "new")
    assert error.status == 409 and "nothing was changed" in error.words
    untouched(world, before)


# ---- a crash in the middle -----------------------------------------------------------------------------------------------------------

def test_a_pending_record_survives_a_new_process_and_can_be_rolled_back(world: World) -> None:
    before = world.env.read_bytes()
    world.switch().prepare("new")  # ...and the app is killed here
    fresh = world.switch()  # a new process reads the record from disk
    assert fresh.pending() and (fresh.view() or {})["state"] == "pending"
    view = fresh.rollback("interrupted")
    assert view["sentence"] == "New model did not start, so Margin went back to Old model. Margin was closed in the middle of the change."
    assert same_but_key_order(world.env.read_bytes(), before)


def test_a_pending_record_survives_a_new_process_and_can_be_committed(world: World) -> None:
    world.switch().prepare("new")
    fresh = world.switch()
    assert fresh.commit()["state"] == "done" and world.keys()["MODEL_FILE"] == "new.gguf"


def test_killed_after_the_record_but_before_server_env_changed_still_rolls_back_cleanly(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    """The record is written FIRST. If the process dies before the keys are written, the record is pending and server.env is still the old one: rollback is a no-op rewrite."""
    before = world.env.read_bytes()
    real = model_env.restore_locked
    calls: list[dict] = []

    def die(path: Path, values: dict) -> None:
        calls.append(values)
        raise KeyboardInterrupt  # not an OSError: nothing in prepare catches it, as a kill would not either

    monkeypatch.setattr(model_env, "restore_locked", die)
    with pytest.raises(KeyboardInterrupt):
        world.switch().prepare("new")
    monkeypatch.setattr(model_env, "restore_locked", real)
    assert calls and world.env.read_bytes() == before
    fresh = world.switch()
    assert fresh.pending()
    fresh.rollback("interrupted")
    assert world.env.read_bytes() == before and not fresh.pending()


def test_a_damaged_record_is_never_acted_on(world: World) -> None:
    world.switch().prepare("new")
    (world.data / "switch.json").write_text("{not json")
    fresh = world.switch()
    assert not fresh.pending() and fresh.view() is None
    with pytest.raises(SwitchRefused):
        fresh.commit()


# ---- logs ------------------------------------------------------------------------------------------------------------------------------

def test_the_log_has_ids_numbers_and_codes_but_no_path(world: World, logs: Path) -> None:
    switch = world.switch()
    switch.prepare("new")
    switch.rollback("memory")
    text = (logs / "models.log").read_text()
    assert "switch.start" in text and "switch.rollback" in text and "reason=memory" in text
    assert "/" not in text and ".gguf" not in text and str(world.data) not in text


def test_positive_control_a_path_in_the_log_would_be_seen(logs: Path) -> None:
    sourcelog.write("models", "planted", where="/somewhere/x.gguf")
    assert ".gguf" in (logs / "models.log").read_text()


# ---- the fit table ----------------------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize(("ram_gib", "size_gb", "band"), [
    (8, 3, "good"), (8, 5, "too-big"), (16, 8.5, "good"), (16, 10, "tight"), (16, 12, "too-big"), (32, 17.5, "good"), (32, 20, "tight"), (32, 24, "too-big"),
    (48, 28, "good"), (48, 33, "tight"), (48, 37, "too-big"), (64, 37, "good"), (64, 42, "tight"), (64, 50, "too-big"),
])
def test_fit_band_table(ram_gib: int, size_gb: float, band: str) -> None:
    assert model_catalog.band_of_bytes(int(size_gb * 1e9), ram_gib * GIB) == band


# ---- the routes and who may call them -------------------------------------------------------------------------------------------------

def test_the_routes_need_the_page_token_and_for_a_switch_the_pairing_token_too(world: World) -> None:
    switch = world.switch()
    post = model_switch_routes.post
    assert post(switch, "switch", {"id": "new"}, False, False)[0] == 403
    assert post(switch, "switch", {"id": "new"}, False, True)[0] == 403  # the pairing token alone is not the app's page
    status, body = post(switch, "switch", {"id": "new"}, True, False)
    assert status == 403 and "cannot start one" in body["error"]
    assert not (world.data / "switch.json").exists()  # a page with its token only changed nothing
    assert post(switch, "commit", {}, True, False)[0] == 403 and post(switch, "rollback", {}, True, False)[0] == 403
    assert post(switch, "switch", {"id": "new"}, True, True)[0] == 200
    assert post(switch, "ack", {}, True, False)[0] == 200  # seeing the outcome needs only the page
    assert post(switch, "ack", {}, False, True)[0] == 403
    assert post(switch, "nope", {}, True, True)[0] == 404 and post(None, "switch", {}, True, True)[0] == 404


def test_a_refusal_is_the_status_and_the_sentence(world: World) -> None:
    status, body = model_switch_routes.post(world.switch(), "switch", {"id": "old"}, True, True)
    assert status == 409 and body == {"error": "Old model is already the model Margin is using."}
    assert model_switch_routes.post(world.switch(), "switch", {}, True, True)[0] == 400


class Served:
    def __init__(self, world: World) -> None:
        bridge = SignedInBrowser()
        bridge.hello(PAIR)
        self.gate = ModelGate("http://127.0.0.1:9")  # nothing listens there: the model is "down"
        self.server = make_server(Store(":memory:"), tree_background=False, allowed_origins={ORIGIN}, data_root=world.data, bridge=bridge, gate=self.gate)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        request = urllib.request.Request(self.base + "/api/ui-token", headers={"Origin": ORIGIN, "Sec-Fetch-Site": "same-site"})
        with urllib.request.urlopen(request, timeout=10) as r:
            self.page = json.loads(r.read())["token"]

    def send(self, method: str, path: str, body: dict | None = None, page: bool = False, desktop: bool = False) -> tuple[int, dict]:
        headers = {"content-type": "application/json"}
        if page:
            headers["x-margin-ui"] = self.page
        if desktop:
            headers["x-bridge-token"] = PAIR
        request = urllib.request.Request(self.base + path, json.dumps(body).encode() if body is not None else None, headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def served(world: World) -> Iterator[Served]:
    s = Served(world)
    yield s
    s.close()


def test_over_http_a_page_alone_cannot_switch_and_the_app_can(world: World, served: Served) -> None:
    before = world.env.read_bytes()
    assert served.send("POST", "/api/models/switch", {"id": "new"})[0] == 403  # no token
    assert served.send("POST", "/api/models/switch", {"id": "new"}, page=True)[0] == 403  # the page token alone
    assert served.send("POST", "/api/models/switch", {"id": "new"}, desktop=True)[0] == 403  # the pairing token alone
    assert world.env.read_bytes() == before and not (world.data / "switch.json").exists()
    status, body = served.send("POST", "/api/models/switch", {"id": "new"}, page=True, desktop=True)
    assert status == 200 and body["switch"]["state"] == "pending" and body["switch"]["to"]["label"] == "New model"
    assert "keys" in body["switch"]  # the desktop app needs them to know which file must be answering
    got = served.send("GET", "/api/models")[1]
    assert got["switch"]["state"] == "pending" and got["replying"] is False
    assert served.send("POST", "/api/models/switch/rollback", {"reason": "exited"}, page=True)[0] == 403
    assert served.send("POST", "/api/models/switch/rollback", {"reason": "exited"}, page=True, desktop=True)[0] == 200
    assert same_but_key_order(world.env.read_bytes(), before)
    assert served.send("GET", "/api/models")[1]["switch"]["state"] == "rolled-back"
    assert served.send("POST", "/api/models/switch/ack", {}, page=True)[1]["switch"]["seen"] is True


def test_the_health_check_route_needs_the_pairing_token(served: Served) -> None:
    assert served.send("POST", "/api/model/health/check", {})[0] == 403
    assert served.send("POST", "/api/model/health/check", {}, page=True)[0] == 403
    status, body = served.send("POST", "/api/model/health/check", {}, desktop=True)
    assert status == 200 and body["state"] == "down"


def test_a_pending_switch_holds_back_background_work_and_the_retry_countdown(world: World, served: Served) -> None:
    assert served.gate.switching() is False
    served.send("POST", "/api/models/switch", {"id": "new"}, page=True, desktop=True)
    assert served.gate.switching() is True and served.gate.is_free() is False
    answer = served.gate.retry.answer()  # the model is "down", but a switch is under way: no countdown starts
    assert answer["state"] == "down" and answer["retry"]["phase"] == "idle"
    served.send("POST", "/api/models/switch/commit", {}, page=True, desktop=True)
    assert served.gate.switching() is False
    assert served.gate.retry.answer()["retry"]["phase"] == "retrying"  # and once it is over, a down model is counted as before


def test_the_models_route_reports_replying_and_the_rolled_back_sentence(world: World) -> None:
    switch = world.switch()
    switch.prepare("new")
    switch.rollback("too-new")
    status, body = models_routes.get(world.data, ["api", "models"], switch, lambda: True)
    assert status == 200 and body["replying"] is True
    assert body["switch"]["sentence"] == "New model did not start, so Margin went back to Old model. It needs a newer llama.cpp than the one Margin has."
    assert "/" not in json.dumps(body["switch"])  # no path in what the page receives


def test_a_second_rollback_changes_nothing_and_keeps_the_first_reason(world: World) -> None:
    switch = world.switch()
    switch.prepare("new")
    first = switch.rollback("memory")
    model_env.restore(world.env, {"MODEL_FILE": "plain.gguf"})  # the person chose something else since: a late second rollback must not undo that
    snapshot = (world.env.read_bytes(), (world.data / "switch.json").read_bytes())
    again = switch.rollback("exited")
    assert again == first and again["reason"] == "memory"
    assert (world.env.read_bytes(), (world.data / "switch.json").read_bytes()) == snapshot


def test_prepare_reads_and_writes_server_env_under_the_server_env_lock(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    held: list[bool] = []
    real = model_env.read_bound

    def watching(path: Path) -> dict[str, str]:
        held.append(path.with_name(path.name + ".lock").exists())
        return real(path)

    monkeypatch.setattr(model_env, "read_bound", watching)
    world.switch().prepare("new")
    assert held and all(held)


# ---- lock order (Opus review 3): a finishing download holds the manager's lock and then writes server.env ---------------------------------------

def test_prepare_does_not_ask_the_download_manager_while_holding_the_file_locks(tmp_path: Path) -> None:
    """The ABBA that froze both sides for 10 s: prepare held the switch.json and server.env locks and then needed the manager's lock, while a download that was finishing held
    the manager's lock and needed the server.env lock. prepare must ask first and lock after (as models_delete does)."""
    from chatstore.downloads_api import DownloadManager

    models = tmp_path / "models"
    for name in ("a.gguf", "b.gguf", "c.gguf"):
        gguf(models / name, b"GGUF" + b"x" * 10)
    env = tmp_path / "server.env"
    env.write_text("MODEL_FILE=a.gguf\n")
    Manifest(tmp_path).save([make_entry("a", "A", "own", models, ["a.gguf"]), make_entry("b", "B", "own", models, ["b.gguf"])])
    manager = DownloadManager(models)
    asked, holding = threading.Event(), threading.Event()
    out: dict[str, float | str] = {}

    def downloading() -> bool:
        asked.set()
        holding.wait(5)  # the finishing download takes the manager's lock at this moment
        return manager.running()

    switch = ModelSwitch(tmp_path, server_env=env, downloading=downloading, ram=lambda: 64e9, free_disk=lambda _p: 500e9)

    def finisher() -> None:
        asked.wait(5)
        with manager._lock:  # what a download does when it completes
            holding.set()
            began = time.monotonic()
            model_env.bind(env, "c.gguf", None, None)
            out["bind"] = time.monotonic() - began

    def switcher() -> None:
        began = time.monotonic()
        try:
            out["prepare"] = str(switch.prepare("b")["state"])
        except SwitchRefused as error:
            out["prepare"] = error.words
        out["prepare_seconds"] = time.monotonic() - began

    threads = [threading.Thread(target=switcher), threading.Thread(target=finisher)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    assert out["prepare"] == "pending", out
    assert float(out["prepare_seconds"]) < 5 and float(out["bind"]) < 5, f"the two locks froze each other: {out}"
    assert model_env.read_bound(env)["MODEL_FILE"] == "b.gguf"
    record = json.loads((tmp_path / "switch.json").read_text())
    assert record["from"]["keys"]["MODEL_FILE"] == "c.gguf", "the download's setting was seen, never silently overwritten"


def test_a_download_cannot_start_resume_or_link_a_file_while_a_switch_is_pending(tmp_path: Path) -> None:
    from chatstore.downloads_api import DownloadBusy, DownloadManager

    chat_id = next(e.id for e in model_catalog.CATALOG if e.role == "chat")
    manager = DownloadManager(tmp_path / "models")
    manager.switching = lambda: True
    for call in (lambda: manager.start(chat_id), lambda: manager.resume(), lambda: manager.use_existing_file(tmp_path / "x.gguf")):
        with pytest.raises(DownloadBusy) as info:
            call()
        assert "changing the chat model" in str(info.value)
    manager.switching = lambda: False
    with pytest.raises(ValueError):  # not blocked any more: the usual answer for an id that is not a choice
        manager.start("nope")


def test_a_real_pending_switch_stops_the_download_manager(world: World) -> None:
    from chatstore.downloads_api import DownloadBusy, DownloadManager

    manager = DownloadManager(world.models)
    switch = world.switch()
    manager.switching = switch.pending
    switch.prepare("new")
    with pytest.raises(DownloadBusy):
        manager.resume()


def test_the_server_gives_the_download_manager_the_pending_switch() -> None:
    source = (Path(__file__).parent.parent / "src/chatstore/server.py").read_text()
    assert "model_downloads.switching = model_switch.pending" in source
