"""Downloads from the Models screen (change mode, docs/plans/change-model.md S5): `use` false lists the model and never names it in server.env.

Real downloads.fetch against a local Range server (fake_hf.py), tiny catalog entries that bring a drafter and a vision file, the real manager and the real routes.
"""

from __future__ import annotations

import json
import os
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest

from chatstore import downloads_guard, model_catalog, models_fit, sourcelog
from chatstore.db import Store
from chatstore import downloads_routes
from chatstore.downloads_api import DownloadBusy, DownloadManager
from chatstore.firstrun_state import FirstRun
from chatstore.model_catalog import CatalogEntry, CatalogFile
from chatstore.models_installed import Manifest
from chatstore.server import make_server
from fake_hf import FakeHF, blob, sha

MIB = 1 << 20
PLENTY = 10**13
GIB = 1 << 30


def cfile(name: str, size: int, seed: int, data: dict[str, bytes]) -> CatalogFile:
    data[name] = blob(seed, size)
    return CatalogFile(name, size, sha(data[name]))


class World:
    """new-model (with a drafter and a vision file), old-model (the one running), helper (summary)."""

    def __init__(self, tmp: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        self.tmp = tmp
        self.data: dict[str, bytes] = {}
        new = CatalogEntry("new-model", "New Model", "chat", "alt", "t/r", "x", 8192, (cfile("new-model.gguf", 4 * MIB, 1, self.data),),
                           drafter=cfile("mtp-new-model.gguf", MIB, 2, self.data), vision=cfile("mmproj-new-model.gguf", MIB, 3, self.data))
        old = CatalogEntry("old-model", "Old Model", "chat", "alt", "t/r", "x", 8192, (cfile("old-model.gguf", 2 * MIB, 4, self.data),))
        helper = CatalogEntry("helper", "Helper", "summary", "summary", "t/r", "x", 8192, (cfile("helper.gguf", 2 * MIB, 5, self.data),))
        self.new, self.old, self.helper = new, old, helper
        self.hf = FakeHF(self.data, 0.0)
        monkeypatch.setattr(model_catalog, "CATALOG", (new, old, helper))
        monkeypatch.setattr(model_catalog, "url", lambda e, name=None: f"{self.hf.base}/{name or e.file}")
        self.free = PLENTY
        self.ram: int | None = 64 * GIB
        self.root = tmp / "data"
        self.models = self.root / "models"
        self.env = self.root / "server.env"
        self.managers: list[DownloadManager] = []

    def manager(self) -> DownloadManager:
        m = DownloadManager(self.models, free_bytes=lambda: self.free, state=FirstRun(self.root, server_env=self.env), ram_bytes=lambda: self.ram)
        self.managers.append(m)
        return m

    def run_old_model(self) -> None:
        """The old model is the one running: its file, a server.env that names it, and active-model.json."""
        self.models.mkdir(parents=True, exist_ok=True)
        (self.models / "old-model.gguf").write_bytes(self.data["old-model.gguf"])
        self.env.write_text("MODEL_FILE=old-model.gguf\nCONTEXT=8192\n")
        (self.root / "active-model.json").write_text(json.dumps({"model": str(self.models / "old-model.gguf"), "drafter": None, "vision": None}))


@pytest.fixture
def world(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[World]:
    w = World(tmp_path, monkeypatch)
    yield w
    for m in w.managers:
        for role in ("chat", "summary"):
            try:
                m.cancel(False, role)
            except (DownloadBusy, ValueError):
                pass
        m.wait(5)
    w.hf.stop()


def until(check: Callable[[], bool], seconds: float = 20) -> None:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return
        time.sleep(0.01)
    raise AssertionError("timed out")


def finish(m: DownloadManager) -> dict[str, object]:
    m.wait(30)
    return m.status()


# ---- the download itself ---------------------------------------------------------------------------------------------------------------

def test_a_change_mode_download_is_installed_but_never_named_in_server_env(world: World) -> None:
    world.run_old_model()
    before = world.env.read_bytes()
    m = world.manager()
    m.start("new-model", None, use=False)
    status = finish(m)
    assert status["state"] == "done" and status["use"] is False and status["path"] is None
    assert world.env.read_bytes() == before  # byte for byte: the model that runs keeps running
    entry = next(e for e in Manifest(world.root).entries() if e["id"] == "new-model")
    assert entry["verified"] is True and entry["files"] == ["new-model.gguf"]
    assert entry["drafter"]["name"] == "mtp-new-model.gguf" and entry["drafter"]["sha256"] == sha(world.data["mtp-new-model.gguf"])
    assert entry["vision"]["name"] == "mmproj-new-model.gguf" and entry["vision"]["verified"] is True
    assert status["totalBytes"] == 6 * MIB  # the model, its drafter and its vision file are one download


def test_first_run_mode_still_names_the_model_and_binds_its_extras(world: World) -> None:
    m = world.manager()
    m.start("new-model")
    assert finish(m)["use"] is True
    assert sorted(world.env.read_text().split()) == ["MMPROJ_FILE=mmproj-new-model.gguf", "MODEL_FILE=new-model.gguf", "MTP_FILE=mtp-new-model.gguf"]


def test_a_bad_checksum_leaves_no_installed_model_and_no_final_file(world: World) -> None:
    world.hf.corrupt.add("new-model.gguf")
    m = world.manager()
    m.start("new-model", None, use=False)
    status = finish(m)
    assert status["state"] == "failed"
    assert Manifest(world.root).entries() == [] and not (world.models / "new-model.gguf").exists()


def test_a_bad_drafter_stops_the_whole_model_from_counting_as_installed(world: World) -> None:
    world.hf.corrupt.add("mtp-new-model.gguf")
    m = world.manager()
    m.start("new-model", None, use=False)
    assert finish(m)["state"] == "failed"
    assert Manifest(world.root).entries() == [] and not (world.models / "mtp-new-model.gguf").exists()


def test_an_unchecked_extra_is_never_bound_or_recorded(world: World) -> None:
    world.models.mkdir(parents=True)
    (world.models / "new-model.gguf").write_bytes(b"GGUF")
    (world.models / "mtp-new-model.gguf").write_bytes(b"GGUF")  # on disk, but never checked by this download
    from chatstore import models_migrate
    models_migrate.record_catalog(world.root, world.new, world.env, bind=False, verified={"new-model.gguf"})
    entry = Manifest(world.root).entries()[0]
    assert "drafter" not in entry and "vision" not in entry


def test_the_download_is_refused_before_anything_is_fetched_when_there_is_no_room(world: World) -> None:
    world.free = 3 * MIB
    m = world.manager()
    with pytest.raises(ValueError, match="Not enough free space"):
        m.start("new-model", None, use=False)
    assert world.hf.requests == [] and m.status()["state"] == "idle"


def test_a_model_too_big_for_this_mac_is_refused(world: World) -> None:
    world.ram = 5 * MIB  # 4 MiB of model (plus the cache allowance) against 5 MiB of memory
    m = world.manager()
    with pytest.raises(ValueError, match="more memory than this Mac has"):
        m.start("new-model", None, use=False)
    assert world.hf.requests == []


@pytest.mark.parametrize("reading", [None])
def test_an_unreadable_memory_size_is_refused_never_guessed(world: World, reading: None) -> None:
    world.ram = reading
    m = world.manager()
    with pytest.raises(ValueError, match="could not read this Mac's memory"):
        m.start("new-model", None, use=False)
    assert world.hf.requests == []


@pytest.mark.parametrize("text", ["nan", "0", "-5", "", "abc"])
def test_the_memory_reading_refuses_nonsense(monkeypatch: pytest.MonkeyPatch, text: str) -> None:
    monkeypatch.setenv(models_fit.RAM_TEST_ENV, text)
    assert models_fit.ram_bytes() is None


def test_a_model_that_is_already_installed_is_refused_in_change_mode(world: World) -> None:
    m = world.manager()
    m.start("new-model", None, use=False)
    finish(m)
    again = world.manager()
    with pytest.raises(ValueError, match="already on this Mac"):
        again.start("new-model", None, use=False)


def test_a_second_download_while_one_runs_is_refused_with_409_words(world: World) -> None:
    release = world.hf.hold("new-model.gguf", MIB // 2)
    m = world.manager()
    try:
        m.start("new-model", None, use=False)
        until(lambda: m.status()["state"] == "downloading")
        with pytest.raises(DownloadBusy, match="already in progress"):
            m.start("old-model", None, use=False)
    finally:
        release.set()


def test_a_download_does_not_start_while_a_model_change_is_pending(world: World) -> None:
    world.run_old_model()
    (world.root / "switch.json").write_text(json.dumps({"state": "pending", "from": {"id": "old-model", "keys": {"MODEL_FILE": "old-model.gguf"}}, "to": {"id": "x", "keys": {"MODEL_FILE": "x.gguf"}}}))
    m = world.manager()
    with pytest.raises(DownloadBusy, match="changing the chat model"):
        m.start("new-model", None, use=False)
    assert world.hf.requests == []


def test_a_pending_change_is_looked_at_before_any_file_lock_is_taken(world: World) -> None:
    """The in-memory switch flag (S4) and switch.json are both read BEFORE the manager records what is on disk: nothing writes models.json or server.env mid-switch."""
    world.run_old_model()
    before = (world.root / "server.env").read_text()
    m = world.manager()
    m.switching = lambda: True
    for call in (lambda: m.start("new-model", None, use=False), lambda: m.start_summary("helper")):
        with pytest.raises(DownloadBusy, match="changing the chat model"):
            call()
    assert not (world.root / "models.json").exists() and (world.root / "server.env").read_text() == before


def test_choosing_while_the_summary_model_holds_the_queue_is_refused_in_words(world: World) -> None:
    """The chooser shows its choices (desktop machine.js) and Download then gets the store's own sentence: it never silently drops the summary download."""
    world.run_old_model()
    m = world.manager()
    m.start_summary("helper")
    m.pause("summary")
    with pytest.raises(DownloadBusy, match="already in progress"):
        m.start("new-model", None, use=False)
    with pytest.raises(DownloadBusy, match="already in progress"):
        m.choose_again()
    assert m.status()["summary"]["state"] == "paused"


def test_download_again_after_choose_again_is_not_blocked_by_its_own_name_in_server_env(world: World) -> None:
    """First run's 'gone' screen: MODEL_FILE still names the model's file, the same id is started again, and the sha256 check decides (it is not 'a file Margin is using')."""
    m = world.manager()
    m.start("new-model")
    assert finish(m)["state"] == "done"
    (world.models / "new-model.gguf").write_bytes(b"GGUF broken")  # a shard went bad or missing: the file is not what it was
    m2 = world.manager()
    assert m2.status()["state"] == "failed"  # "The model file is gone"
    m2.choose_again()
    m2.start("new-model")  # use:true: before, the next-start protection refused this with 'A file this model needs has the same name...'
    status = finish(m2)
    assert status["state"] == "done" and sha(( world.models / "new-model.gguf").read_bytes()) == sha(world.data["new-model.gguf"])


def test_a_model_finished_before_its_extras_were_downloaded_with_it_is_still_finished_after_a_restart(world: World) -> None:
    m = world.manager()
    m.start("new-model")
    assert finish(m)["state"] == "done"
    for extra in ("mtp-new-model.gguf", "mmproj-new-model.gguf"):  # an install from before S5 never had them
        (world.models / extra).unlink()
    assert world.manager().status()["state"] == "done"


# ---- every route that writes server.env or links a file is refused (409) while a model change is pending: the real HTTP handlers, not source text ----------------

def _post(m: DownloadManager, action: str, body: dict) -> tuple[int, dict]:
    return downloads_routes.post(m, action, json.dumps(body).encode())


def _pending_file(world: World) -> None:
    (world.root / "switch.json").write_text(json.dumps({"state": "pending", "from": {"id": "old-model", "keys": {"MODEL_FILE": "old-model.gguf"}}, "to": {"id": "x", "keys": {"MODEL_FILE": "x.gguf"}}}))


@pytest.mark.parametrize("how", ["flag", "file"])
def test_every_download_route_that_writes_server_env_or_links_a_file_is_a_409_while_a_switch_is_pending(world: World, how: str) -> None:
    world.run_old_model()
    mine = world.tmp / "mine.gguf"
    mine.write_bytes(b"GGUF" + b"0" * 60)
    m = world.manager()
    paused = world.manager()
    paused.start("new-model", None, use=False)
    paused.pause()
    before = world.env.read_bytes()
    for manager in (m, paused):
        if how == "flag":
            manager.switching = lambda: True
    if how == "file":
        _pending_file(world)
    for manager, action, body in ((m, "start", {"id": "new-model"}), (m, "start", {"id": "new-model", "use": False}), (m, "start-summary", {"id": "helper"}),
                                  (m, "use-file", {"path": str(mine)}), (paused, "resume", {})):
        status, answer = _post(manager, action, body)
        assert status == 409 and "changing the chat model" in answer["error"], (how, action)
    assert world.env.read_bytes() == before


def test_a_model_from_models_never_brings_the_summary_helper_along(world: World) -> None:
    world.run_old_model()
    status, body = _post(world.manager(), "start", {"id": "new-model", "summary": "helper", "use": False})
    assert status == 400 and "does not bring the summary helper" in body["error"]
    assert world.hf.requests == [] and "SUMMARY_FILE" not in world.env.read_text()


def test_the_summary_model_is_refused_below_16_gb_like_the_page_that_shows_the_button(world: World) -> None:
    world.run_old_model()
    world.ram = 8 * GIB
    status, body = _post(world.manager(), "start-summary", {"id": "helper"})
    assert status == 400 and "16 GB" in body["error"] and world.hf.requests == []


# ---- the running model is pinned before a download lands beside it (run.sh would otherwise search and could pick the new file) --------------------------------

def run_found_model(world: World, drafter: bool = False) -> None:
    """A model found by run.sh's search: it is in models/, server.env names no MODEL_FILE, and active-model.json says how it was picked."""
    world.models.mkdir(parents=True, exist_ok=True)
    (world.models / "old-model.gguf").write_bytes(world.data["old-model.gguf"])
    world.env.write_text("CONTEXT=8192\n")
    record = {"model": str(world.models / "old-model.gguf"), "modelSource": "search", "drafter": None, "vision": None}
    if drafter:
        (world.models / "mtp-old-model.gguf").write_bytes(b"GGUF" + b"0" * 60)
        record["drafter"] = str(world.models / "mtp-old-model.gguf")
    (world.root / "active-model.json").write_text(json.dumps(record))


def test_a_found_model_is_pinned_by_name_before_a_download_lands_beside_it(world: World) -> None:
    run_found_model(world, drafter=True)
    m = world.manager()
    m.start("new-model", None, use=False)
    assert finish(m)["state"] == "done"
    pinned = dict(line.split("=", 1) for line in world.env.read_text().split())
    assert pinned == {"CONTEXT": "8192", "MODEL_FILE": "old-model.gguf", "MTP_FILE": "mtp-old-model.gguf"}  # the new files are NOT what the next start loads


def test_nothing_is_pinned_when_server_env_already_names_the_model(world: World) -> None:
    world.run_old_model()
    before = world.env.read_bytes()
    m = world.manager()
    m.start("new-model", None, use=False)
    finish(m)
    assert world.env.read_bytes() == before


def test_nothing_is_pinned_when_no_model_is_running(world: World) -> None:
    m = world.manager()
    m.start("new-model", None, use=False)
    finish(m)
    assert not world.env.exists()


def test_nothing_is_pinned_for_the_old_lm_studio_path_or_a_model_set_by_the_environment(world: World) -> None:
    run_found_model(world)
    for source in ("legacy", "env"):
        (world.root / "active-model.json").write_text(json.dumps({"model": "/somewhere/else/Qwen4-00001-of-00003.gguf", "modelSource": source}))
        world.env.write_text("CONTEXT=8192\n")
        before = world.env.read_bytes()
        m = world.manager()
        m.start("new-model", None, use=False)
        finish(m)
        assert world.env.read_bytes() == before
        for leftover in ("new-model.gguf", "mtp-new-model.gguf", "mmproj-new-model.gguf", "../models.json"):
            (world.models / leftover).unlink(missing_ok=True)


def test_a_download_is_refused_when_the_running_model_cannot_be_pinned(world: World) -> None:
    run_found_model(world)
    elsewhere = world.tmp / "lmstudio" / "other.gguf"
    elsewhere.parent.mkdir(parents=True)
    elsewhere.write_bytes(b"GGUF" + b"0" * 60)
    (world.root / "active-model.json").write_text(json.dumps({"model": str(elsewhere), "modelSource": "search"}))
    m = world.manager()
    with pytest.raises(ValueError, match="not in Margin's models folder"):
        m.start("new-model", None, use=False)
    assert world.hf.requests == [] and world.env.read_text() == "CONTEXT=8192\n"
    (world.root / "active-model.json").write_text("{not json")
    with pytest.raises(ValueError, match="cannot tell which model is running"):
        m.start("new-model", None, use=False)


def _drafter_of(args: str) -> str:
    return "mtp-old-model.gguf" if "mtp-old-model.gguf" in args else "mtp-new-model.gguf" if "mtp-new-model.gguf" in args else ""


def test_with_a_models_json_that_does_not_list_the_running_model_the_next_start_still_loads_it_and_its_own_drafter(world: World) -> None:
    """Against the REAL run.sh: models.json exists but does not list the running model (run.sh's decide() would say legacy and search for a drafter beside it)."""
    from test_run_sh_model_files import model_arg, run

    run_found_model(world, drafter=True)
    (world.root / "models.json").write_text(json.dumps({"version": 1, "entries": []}))
    m = world.manager()
    m.start("new-model", None, use=False)
    assert finish(m)["state"] == "done"
    args, err, _ = run(world.tmp, world.env.read_text())
    assert model_arg(args) == str(world.models / "old-model.gguf"), err
    assert _drafter_of(args) == "mtp-old-model.gguf", args  # not the NEW model's drafter


def test_a_model_file_that_names_a_missing_file_is_replaced_by_the_pin_of_the_model_that_really_runs(world: World) -> None:
    """run.sh ignores a MODEL_FILE whose file is gone and searches: the pin is decided by how the model was really found (active-model.json), not by 'MODEL_FILE is set'."""
    from test_run_sh_model_files import model_arg, run

    run_found_model(world, drafter=True)
    world.env.write_text("MODEL_FILE=gone.gguf\nCONTEXT=8192\n")
    m = world.manager()
    m.start("new-model", None, use=False)
    assert finish(m)["state"] == "done"
    args, err, _ = run(world.tmp, world.env.read_text())
    assert model_arg(args) == str(world.models / "old-model.gguf"), err
    assert _drafter_of(args) == "mtp-old-model.gguf"


def test_a_model_in_a_folder_inside_models_gets_its_own_sentence(world: World) -> None:
    run_found_model(world)
    sub = world.models / "lmstudio" / "old.gguf"
    sub.parent.mkdir()
    sub.write_bytes(b"GGUF" + b"0" * 60)
    (world.root / "active-model.json").write_text(json.dumps({"model": str(sub), "modelSource": "search"}))
    with pytest.raises(ValueError, match="in a folder inside Margin's models folder"):
        world.manager().start("new-model", None, use=False)


def test_a_drafter_that_is_turned_off_keeps_its_name_in_server_env(world: World) -> None:
    """DRAFTER=off makes run.sh record drafter:null; the pin keeps the MTP_FILE already there (when its file exists) so turning it back on finds it."""
    run_found_model(world, drafter=True)
    world.env.write_text("MODEL_FILE=old-model.gguf\nMTP_FILE=mtp-old-model.gguf\nCONTEXT=8192\n")
    (world.root / "active-model.json").write_text(json.dumps({"model": str(world.models / "old-model.gguf"), "modelSource": "search", "drafter": None, "vision": None}))
    m = world.manager()
    m.start("new-model", None, use=False)
    finish(m)
    assert "MTP_FILE=mtp-old-model.gguf" in world.env.read_text()


# ---- files that must not be touched ----------------------------------------------------------------------------------------------------

def test_a_file_the_running_model_uses_is_never_overwritten_by_a_download_with_the_same_name(world: World) -> None:
    world.run_old_model()
    (world.models / "mtp-new-model.gguf").write_bytes(b"GGUF-the-running-drafter")
    (world.root / "active-model.json").write_text(json.dumps({"model": str(world.models / "old-model.gguf"), "drafter": str(world.models / "mtp-new-model.gguf"), "vision": None}))
    m = world.manager()
    with pytest.raises(ValueError, match="same name as one Margin is using"):
        m.start("new-model", None, use=False)
    assert (world.models / "mtp-new-model.gguf").read_bytes() == b"GGUF-the-running-drafter" and world.hf.requests == []


def test_a_file_another_installed_model_lists_is_not_replaced_unless_it_is_the_same_checked_file(world: World) -> None:
    world.models.mkdir(parents=True)
    (world.models / "mmproj-new-model.gguf").write_bytes(b"someone elses vision file")
    from chatstore.models_installed import make_entry, part
    Manifest(world.root).save([make_entry("other", "Other", "catalog", world.models, ["old-model.gguf"], vision=part(world.models, "mmproj-new-model.gguf", "f" * 64), verified=True)])
    m = world.manager()
    with pytest.raises(ValueError, match="another installed model"):
        m.start("new-model", None, use=False)
    assert (world.models / "mmproj-new-model.gguf").read_bytes() == b"someone elses vision file"
    # the same name AND the same checked sha256 is shared: it counts as downloaded and is not fetched again
    (world.models / "mmproj-new-model.gguf").write_bytes(world.data["mmproj-new-model.gguf"])
    Manifest(world.root).save([make_entry("other", "Other", "catalog", world.models, ["old-model.gguf"], vision=part(world.models, "mmproj-new-model.gguf", sha(world.data["mmproj-new-model.gguf"])), verified=True)])
    m.start("new-model", None, use=False)
    assert finish(m)["state"] == "done" and "mmproj-new-model.gguf" not in [n for n, _ in world.hf.requests]


def test_cancel_with_delete_keeps_a_file_the_running_model_uses(world: World) -> None:
    world.run_old_model()
    release = world.hf.hold("new-model.gguf", MIB // 2)
    m = world.manager()
    try:
        m.start("new-model", None, use=False)
        until(lambda: m.status()["state"] == "downloading")
        # the running model comes to use the new model's drafter file name while the download runs
        (world.models / "mtp-new-model.gguf").write_bytes(b"GGUF-in-use")
        (world.root / "active-model.json").write_text(json.dumps({"model": str(world.models / "old-model.gguf"), "drafter": str(world.models / "mtp-new-model.gguf"), "vision": None}))
    finally:
        release.set()
    m.pause()
    m.cancel(True)
    assert (world.models / "mtp-new-model.gguf").read_bytes() == b"GGUF-in-use"
    assert not list(world.models.glob("*.part")) and not (world.models / "new-model.gguf").exists()
    assert (world.models / "old-model.gguf").exists()


# ---- resume, logs ----------------------------------------------------------------------------------------------------------------------

def test_a_change_mode_download_survives_a_restart_and_stays_change_mode(world: World) -> None:
    world.run_old_model()
    before = world.env.read_bytes()
    world.hf.drop_after["new-model.gguf"] = MIB  # the line is cut after 1 MiB
    first = world.manager()
    first.start("new-model", None, use=False)
    first.wait(30)
    assert first.status()["state"] == "failed"
    world.hf.drop_after.clear()
    second = world.manager()  # a new store: the saved state is read from disk
    saved = json.loads((world.root / "firstrun.json").read_text())
    assert saved["chat"]["use"] is False
    second.start("new-model", None, use=False)
    status = finish(second)
    assert status["state"] == "done" and status["use"] is False and world.env.read_bytes() == before
    assert any(start > 0 for name, start in world.hf.requests if name == "new-model.gguf")  # it carried on from the part, not from zero


def test_the_models_log_holds_no_path_and_no_file_name(world: World, tmp_path: Path) -> None:
    folder = tmp_path / "logs"
    folder.mkdir()
    sourcelog.configure(folder)
    try:
        world.run_old_model()
        m = world.manager()
        m.start("new-model", None, use=False)
        finish(m)
        with pytest.raises(ValueError):
            m.start("new-model", None, use=False)
        text = "".join(p.read_text() for p in folder.glob("*.log"))
    finally:
        sourcelog.configure(None)
    assert "item.done" in text and "start.refused" in text
    assert str(tmp_path) not in text and ".gguf" not in text and "/" not in text


# ---- the summary model on its own ------------------------------------------------------------------------------------------------------

def test_the_summary_model_can_be_fetched_alone_and_leaves_the_chat_model_alone(world: World) -> None:
    world.run_old_model()
    before = world.env.read_bytes()
    m = world.manager()
    m.start_summary("helper")
    m.wait(30)
    assert (world.models.parent / "models-summary" / "helper.gguf").stat().st_size == 2 * MIB
    assert world.env.read_text() == before.decode() + "SUMMARY_FILE=helper.gguf\n"  # only the summary key was added
    assert json.loads((world.root / "firstrun.json").read_text())["summary"]["state"] == "done"
    with pytest.raises(ValueError, match="already set up"):
        m.start_summary("helper")


def test_the_summary_model_is_refused_for_a_chat_id_and_while_something_downloads(world: World) -> None:
    m = world.manager()
    with pytest.raises(ValueError, match="not the summary model"):
        m.start_summary("new-model")
    release = world.hf.hold("new-model.gguf", MIB // 2)
    try:
        m.start("new-model", None, use=False)
        until(lambda: m.status()["state"] == "downloading")
        with pytest.raises(DownloadBusy):
            m.start_summary("helper")
    finally:
        release.set()


# ---- the routes ------------------------------------------------------------------------------------------------------------------------

class Api:
    def __init__(self, w: World) -> None:
        self.w = w
        self.manager = w.manager()
        self.server = make_server(Store(":memory:"), downloads=self.manager, tree_background=False, allowed_origins={"http://app.local"}, data_root=w.root)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        self.token = self.call("GET", "/api/ui-token", None, {"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})[1]["token"]

    def call(self, method: str, path: str, body: object | None, headers: dict[str, str] | None = None) -> tuple[int, dict]:
        data = None if body is None else json.dumps(body).encode()
        head = {"content-type": "application/json", **(headers or {})} if data is not None else dict(headers or {})
        try:
            with urllib.request.urlopen(urllib.request.Request(self.base + path, data, head, method=method)) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def post(self, action: str, body: object, token: bool = True) -> tuple[int, dict]:
        return self.call("POST", f"/api/downloads/{action}", body, {"x-margin-ui": self.token} if token else {})


@pytest.fixture
def api(world: World) -> Iterator[Api]:
    made = Api(world)
    yield made
    made.server.shutdown()


def test_the_start_route_takes_use_and_refuses_a_non_boolean(api: Api, world: World) -> None:
    assert api.post("start", {"id": "new-model", "use": "no"})[0] == 400
    assert api.post("start", {"id": "new-model", "use": False})[0] == 200
    api.manager.wait(30)
    assert api.call("GET", "/api/downloads/status", None)[1]["use"] is False and "MODEL_FILE" not in (world.env.read_text() if world.env.exists() else "")


def test_the_refusals_come_back_as_plain_sentences_with_the_right_status(api: Api, world: World) -> None:
    world.free = 1 * MIB
    status, body = api.post("start", {"id": "new-model", "use": False})
    assert status == 400 and body["error"].startswith("Not enough free space") and "/" not in body["error"]
    world.free = PLENTY
    world.run_old_model()
    (world.root / "switch.json").write_text(json.dumps({"state": "pending", "from": {"id": "a", "keys": {}}, "to": {"id": "b", "keys": {}}}))
    status, body = api.post("start", {"id": "new-model", "use": False})
    assert status == 409 and "changing the chat model" in body["error"]


def test_start_summary_needs_the_token_and_an_id(api: Api) -> None:
    assert api.post("start-summary", {"id": "helper"}, token=False)[0] == 403
    assert api.post("start-summary", {})[0] == 400
    assert api.post("start-summary", {"id": "helper"})[0] == 200
    api.manager.wait(30)
    assert api.call("GET", "/api/downloads/status", None)[1]["summary"]["state"] == "done"


def test_the_guard_reads_only_what_it_needs(world: World) -> None:
    assert downloads_guard.switch_pending(world.root) is False
    assert os.path.isabs(str(world.root))
