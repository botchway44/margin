"""The two-item download queue (downloads_api.py, C-90 step 2): chat model then summary helper, shards, pause/resume/cancel/skip per item, restart.

Real downloads.fetch against a local Range server (fake_hf.py), a tiny pinned catalog, no sleeping on the network.
"""

from __future__ import annotations

import json
import os
import shutil
import threading
import time
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest

from chatstore import downloads, model_catalog
from chatstore.downloads import LowDisk, Paused
from chatstore.downloads_api import DownloadBusy, DownloadManager
from chatstore.firstrun_state import FirstRun
from chatstore.model_catalog import CatalogEntry, CatalogFile
from fake_hf import FakeHF, blob, sha

MIB = 1 << 20
PLENTY = 10**13


def entry(ident: str, role: str, sizes: list[int], seed: int) -> tuple[CatalogEntry, dict[str, bytes]]:
    names = [f"{ident}.gguf"] if len(sizes) == 1 else [f"{ident}-{n:05d}-of-{len(sizes):05d}.gguf" for n in range(1, len(sizes) + 1)]
    data = {name: blob(seed + i, size) for i, (name, size) in enumerate(zip(names, sizes, strict=True))}
    files = tuple(CatalogFile(name, len(data[name]), sha(data[name])) for name in names)
    return CatalogEntry(ident, ident, role, "alt" if role == "chat" else "summary", "test/repo", "Apache-2.0", 8192, files), data


class World:
    def __init__(self, tmp: Path, monkeypatch: pytest.MonkeyPatch, pace: float = 0.0) -> None:
        self.tmp = tmp
        chat, a = entry("chat", "chat", [5 * MIB], 1)
        shards, b = entry("shards", "chat", [3 * MIB, 3 * MIB, 3 * MIB], 10)
        summary, c = entry("helper", "summary", [3 * MIB], 100)
        self.hf = FakeHF({**a, **b, **c}, pace)
        monkeypatch.setattr(model_catalog, "CATALOG", (chat, shards, summary))
        monkeypatch.setattr(model_catalog, "url", lambda e, name=None: f"{self.hf.base}/{name or e.file}")
        self.free_fn: Callable[[], int] = lambda: PLENTY
        self.managers: list[DownloadManager] = []

    def manager(self, root: Path | None = None, fetch: Callable[..., Path] = downloads.fetch) -> DownloadManager:
        root = root or self.tmp / "data"
        state = FirstRun(root, server_env=root / "server.env")
        m = DownloadManager(root / "models", fetch, free_bytes=lambda: self.free_fn(), state=state)
        self.managers.append(m)
        return m

    def env(self, root: Path | None = None) -> str:
        path = (root or self.tmp / "data") / "server.env"
        return path.read_text() if path.exists() else ""


@pytest.fixture
def world(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[World]:
    w = World(tmp_path, monkeypatch, pace=0.004)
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


def summary_of(status: dict[str, object]) -> dict[str, object]:
    """The `summary` part of a status, narrowed to a dict (a test that reads it expects one)."""
    summary = status["summary"]
    assert isinstance(summary, dict)
    return summary


def states(m: DownloadManager) -> tuple[str, str]:
    s = m.status()
    summary = s["summary"]
    assert summary is None or isinstance(summary, dict)
    return str(s["state"]), "-" if summary is None else str(summary["state"])


def test_chat_then_summary_in_that_order_and_the_summary_lands_in_models_summary(world: World) -> None:
    m = world.manager()
    m.start("chat", "helper")
    m.wait(30)
    assert states(m) == ("done", "done")
    data = world.tmp / "data"
    assert (data / "models" / "chat.gguf").stat().st_size == 5 * MIB
    assert (data / "models-summary" / "helper.gguf").stat().st_size == 3 * MIB
    assert not list((data / "models").glob("helper*")) and not list(data.rglob("*.part"))
    order = [name for name, _ in world.hf.requests]
    assert order == ["chat.gguf", "helper.gguf"]
    assert world.env() == "MODEL_FILE=chat.gguf\nSUMMARY_FILE=helper.gguf\n"
    saved = json.loads((data / "firstrun.json").read_text())
    assert saved["state"] == "done" and saved["chat"]["state"] == "done" and saved["summary"]["state"] == "done"


def test_the_summary_waits_for_the_chat_model(world: World) -> None:
    m = world.manager()
    m.start("chat", "helper")
    until(lambda: world.hf.requests != [])
    assert states(m)[1] == "queued" and ("helper.gguf") not in [n for n, _ in world.hf.requests]
    m.wait(30)


def test_chat_alone_when_no_summary_is_asked_for(world: World) -> None:
    m = world.manager()
    m.start("chat")
    m.wait(30)
    assert states(m) == ("done", "-") and m.status()["summary"] is None
    assert world.env() == "MODEL_FILE=chat.gguf\n"


def test_start_checks_the_ids(world: World) -> None:
    m = world.manager()
    with pytest.raises(ValueError, match="not one of the choices"):
        m.start("nope")
    with pytest.raises(ValueError, match="summary"):
        m.start("helper")  # the helper is never the chat model
    with pytest.raises(ValueError, match="not one of the choices"):
        m.start("chat", "nope")
    with pytest.raises(ValueError, match="helper"):
        m.start("chat", "chat")  # a chat model is not a summary helper
    assert world.hf.requests == []


def test_pause_the_chat_model_holds_the_summary_and_resume_carries_on_with_a_range_request(world: World) -> None:
    m = world.manager()
    m.start("chat", "helper")
    until(lambda: m.status()["doneBytes"] > MIB)
    m.pause()
    until(lambda: states(m)[0] == "paused")
    time.sleep(0.2)
    assert states(m) == ("paused", "queued") and world.hf.asked_for("helper.gguf") == []
    part = world.tmp / "data" / "models" / "chat.gguf.part"
    kept = part.stat().st_size
    assert kept >= MIB
    m.resume()
    m.wait(30)
    assert states(m) == ("done", "done")
    assert world.hf.asked_for("chat.gguf")[0] == 0 and world.hf.asked_for("chat.gguf")[-1] >= kept - MIB  # continued, not restarted
    assert (world.tmp / "data" / "models" / "chat.gguf").read_bytes() == world.hf.files["chat.gguf"]


def test_pause_resume_cancel_the_summary_alone_leave_the_chat_model_done(world: World) -> None:
    m = world.manager()
    m.start("chat", "helper")
    until(lambda: states(m)[0] == "done" and states(m)[1] == "downloading" and summary_of(m.status())["doneBytes"] > 0)
    m.pause("summary")
    until(lambda: states(m)[1] == "paused")
    assert states(m)[0] == "done"
    assert (world.tmp / "data" / "models-summary" / "helper.gguf.part").exists()
    m.resume("summary")
    m.wait(30)
    assert states(m) == ("done", "done")
    with pytest.raises(DownloadBusy):
        m.pause("summary")  # nothing left to pause


def test_cancel_the_summary_deletes_only_the_summary_part(world: World) -> None:
    m = world.manager()
    m.start("chat", "helper")
    until(lambda: states(m)[1] == "downloading" and summary_of(m.status())["doneBytes"] > 0)
    m.cancel(True, "summary")
    m.wait(10)
    assert states(m) == ("done", "cancelled")
    assert not (world.tmp / "data" / "models-summary" / "helper.gguf.part").exists()
    assert (world.tmp / "data" / "models" / "chat.gguf").exists() and "SUMMARY_FILE" not in world.env()


def test_cancel_the_chat_model_cancels_the_waiting_summary_and_can_delete_the_part(world: World) -> None:
    m = world.manager()
    m.start("chat", "helper")
    until(lambda: m.status()["doneBytes"] > 0)
    m.cancel(True)
    m.wait(10)
    assert states(m) == ("cancelled", "cancelled")
    assert not list((world.tmp / "data").rglob("*.part")) and "MODEL_FILE" not in world.env()
    assert world.hf.asked_for("helper.gguf") == []
    m.start("chat", "helper")  # a cancelled queue can be started again
    m.wait(30)
    assert states(m) == ("done", "done")


def test_cancel_keeping_the_part_lets_a_later_start_continue(world: World) -> None:
    m = world.manager()
    m.start("chat")
    until(lambda: m.status()["doneBytes"] > MIB)
    m.cancel(False)
    m.wait(10)
    kept = (world.tmp / "data" / "models" / "chat.gguf.part").stat().st_size
    m.start("chat")
    m.wait(30)
    assert states(m)[0] == "done" and world.hf.asked_for("chat.gguf")[-1] >= kept - MIB


def test_skip_the_summary_while_the_chat_model_downloads_never_asks_for_it(world: World) -> None:
    m = world.manager()
    m.start("chat", "helper")
    until(lambda: m.status()["doneBytes"] > 0)
    m.skip()
    m.wait(30)
    assert states(m) == ("done", "skipped") and world.hf.asked_for("helper.gguf") == []
    assert json.loads((world.tmp / "data" / "firstrun.json").read_text())["state"] == "done"  # chatting can start


def test_skip_a_running_summary_keeps_its_part_and_it_can_be_resumed_later(world: World) -> None:
    m = world.manager()
    m.start("chat", "helper")
    until(lambda: states(m)[1] == "downloading" and summary_of(m.status())["doneBytes"] > 0)
    m.skip()
    until(lambda: states(m)[1] == "skipped")
    m.wait(10)
    assert (world.tmp / "data" / "models-summary" / "helper.gguf.part").exists() and states(m)[0] == "done"
    m.resume("summary")
    m.wait(30)
    assert states(m) == ("done", "done") and "SUMMARY_FILE=helper.gguf" in world.env()


def test_skip_with_no_summary_is_refused(world: World) -> None:
    m = world.manager()
    m.start("chat")
    with pytest.raises(DownloadBusy):
        m.skip()
    m.wait(30)


def test_a_summary_that_fails_leaves_the_chat_model_done_and_chatting_working(world: World) -> None:
    world.hf.missing.add("helper.gguf")
    m = world.manager()
    m.start("chat", "helper")
    m.wait(30)
    s = m.status()
    assert states(m) == ("done", "failed") and summary_of(s)["message"]
    assert "MODEL_FILE=chat.gguf" in world.env() and "SUMMARY_FILE" not in world.env()
    saved = json.loads((world.tmp / "data" / "firstrun.json").read_text())
    assert saved["state"] == "done" and saved["chat"]["state"] == "done" and saved["summary"]["state"] == "failed"


def test_a_summary_with_wrong_bytes_is_thrown_away_and_never_gets_its_name(world: World) -> None:
    world.hf.corrupt.add("helper.gguf")
    m = world.manager()
    m.start("chat", "helper")
    m.wait(30)
    assert states(m) == ("done", "failed")
    assert not (world.tmp / "data" / "models-summary" / "helper.gguf").exists() and not list((world.tmp / "data" / "models-summary").glob("*.part"))
    assert "SUMMARY_FILE" not in world.env()


def test_a_chat_model_with_wrong_bytes_never_gets_its_name_and_no_summary_is_tried(world: World) -> None:
    world.hf.corrupt.add("chat.gguf")
    m = world.manager()
    m.start("chat", "helper")
    m.wait(30)
    s = m.status()
    assert s["state"] == "failed" and "did not match" in str(s["message"])
    assert not (world.tmp / "data" / "models" / "chat.gguf").exists() and not list((world.tmp / "data" / "models").glob("*.part"))
    assert world.env() == "" and world.hf.asked_for("helper.gguf") == []
    world.hf.corrupt.clear()
    m.start("chat", "helper")  # try again
    m.wait(30)
    assert states(m) == ("done", "done")


def test_shards_download_in_order_into_models_and_model_file_names_the_first(world: World) -> None:
    m = world.manager()
    m.start("shards")
    m.wait(30)
    names = [f"shards-0000{n}-of-00003.gguf" for n in (1, 2, 3)]
    assert [n for n, _ in world.hf.requests] == names
    for name in names:
        assert (world.tmp / "data" / "models" / name).read_bytes() == world.hf.files[name]
    s = m.status()
    assert s["state"] == "done" and s["doneBytes"] == s["totalBytes"] == 9 * MIB and s["path"] == str(world.tmp / "data" / "models" / names[0])
    assert world.env() == f"MODEL_FILE={names[0]}\n"


def test_a_wrong_second_shard_leaves_the_first_kept_and_the_second_unnamed(world: World) -> None:
    world.hf.corrupt.add("shards-00002-of-00003.gguf")
    m = world.manager()
    m.start("shards")
    m.wait(30)
    models = world.tmp / "data" / "models"
    assert m.status()["state"] == "failed" and (models / "shards-00001-of-00003.gguf").exists()
    assert not (models / "shards-00002-of-00003.gguf").exists() and world.env() == ""
    world.hf.corrupt.clear()
    world.hf.requests.clear()
    m.start("shards")
    m.wait(30)
    assert m.status()["state"] == "done" and "shards-00001-of-00003.gguf" not in [n for n, _ in world.hf.requests]  # the first shard is not fetched again


def test_shards_resume_after_the_store_died_mid_shard(world: World) -> None:
    """A copy of the data folder taken while shard 2 is half there is exactly what a killed store leaves behind; a NEW manager continues from it."""
    m = world.manager()
    m.start("shards", "helper")
    models = world.tmp / "data" / "models"
    part = models / "shards-00002-of-00003.gguf.part"
    until(lambda: part.exists() and part.stat().st_size >= MIB)
    crash = world.tmp / "crashed"
    shutil.copytree(world.tmp / "data", crash)
    m.cancel(False)
    m.wait(10)
    kept = (crash / "models" / "shards-00002-of-00003.gguf.part").stat().st_size
    assert (crash / "models" / "shards-00001-of-00003.gguf").exists() and kept >= MIB
    world.hf.requests.clear()
    fresh = world.manager(crash)
    first = fresh.status()  # a killed store comes back paused, with the bytes it had
    assert first["state"] == "paused" and first["doneBytes"] >= 3 * MIB + kept and "helper" in str(summary_of(first)["id"])
    fresh.resume()
    fresh.wait(30)
    assert states(fresh) == ("done", "done")
    asked = world.hf.requests
    assert [n for n, _ in asked][:2] == ["shards-00002-of-00003.gguf", "shards-00003-of-00003.gguf"]  # not shard 1 again
    assert asked[0][1] >= kept - MIB and asked[0][1] > 0  # shard 2 continued with a Range request
    for n in (1, 2, 3):
        name = f"shards-0000{n}-of-00003.gguf"
        assert (crash / "models" / name).read_bytes() == world.hf.files[name]


def test_a_second_manager_start_also_continues_a_part(world: World) -> None:
    m = world.manager()
    m.start("chat")
    part = world.tmp / "data" / "models" / "chat.gguf.part"
    until(lambda: part.exists() and part.stat().st_size >= MIB)
    crash = world.tmp / "crashed"
    shutil.copytree(world.tmp / "data", crash)
    m.cancel(False)
    m.wait(10)
    world.hf.requests.clear()
    fresh = world.manager(crash)
    fresh.start("chat")
    fresh.wait(30)
    assert states(fresh)[0] == "done" and world.hf.requests[0][1] > 0


def test_a_restored_state_with_an_unknown_model_is_ignored(world: World) -> None:
    root = world.tmp / "data"
    root.mkdir()
    (root / "firstrun.json").write_text(json.dumps({"state": "downloading", "chat": {"id": "gone", "file": "x.gguf", "source": "download", "state": "downloading", "verified": []}, "summary": None}))
    m = world.manager()
    assert m.status()["state"] == "idle"


def test_not_enough_disk_at_the_start_of_an_item_pauses_before_asking_for_anything(world: World) -> None:
    world.free_fn = lambda: 5 * MIB + 1_999_999_999  # one byte short of the file plus the 2 GB margin
    m = world.manager()
    m.start("chat", "helper")
    m.wait(10)
    s = m.status()
    assert s["state"] == "paused" and "space" in str(s["message"]).lower() and world.hf.requests == []
    world.free_fn = lambda: 5 * MIB + 2_000_000_000
    m.resume()
    until(lambda: states(m)[0] == "done")
    assert world.hf.asked_for("chat.gguf") == [0]


def test_the_summary_is_checked_for_room_when_its_turn_comes(world: World) -> None:
    m = world.manager()
    m.start("chat", "helper")
    chat_file = world.tmp / "data" / "models" / "chat.gguf"
    world.free_fn = lambda: 1_000 if chat_file.exists() else PLENTY  # the disk is full by the time the chat model is down
    m.wait(30)
    assert states(m) == ("done", "paused") and "space" in str(summary_of(m.status())["message"]).lower()
    assert world.hf.asked_for("helper.gguf") == []
    world.free_fn = lambda: PLENTY
    m.resume("summary")
    m.wait(30)
    assert states(m) == ("done", "done")


def test_low_disk_in_the_middle_pauses_keeps_the_part_and_resumes(world: World) -> None:
    attempts = {"n": 0}

    def flaky(url: str, dest: Path, expected_bytes: int, expected_sha256: str, progress: Callable[[int, int], None] | None = None, stop: threading.Event | None = None, free_bytes: Callable[[], int] | None = None) -> Path:
        attempts["n"] += 1
        part = dest.with_name(dest.name + ".part")
        if attempts["n"] == 1:
            dest.parent.mkdir(parents=True, exist_ok=True)
            part.write_bytes(world.hf.files["chat.gguf"][:100])
            raise LowDisk(part)
        return downloads.fetch(url, dest, expected_bytes, expected_sha256, progress, stop, free_bytes)

    m = world.manager(fetch=flaky)
    m.start("chat")
    m.wait(10)
    s = m.status()
    assert s["state"] == "paused" and "space" in str(s["message"]).lower()
    assert (world.tmp / "data" / "models" / "chat.gguf.part").stat().st_size == 100
    m.resume()
    m.wait(30)
    assert states(m)[0] == "done"


def test_a_second_start_is_busy_while_any_item_is_active_or_paused(world: World) -> None:
    m = world.manager()
    m.start("chat", "helper")
    with pytest.raises(DownloadBusy):
        m.start("chat")
    m.pause()
    until(lambda: states(m)[0] == "paused")
    with pytest.raises(DownloadBusy):
        m.start("shards")
    m.cancel(False)
    m.wait(10)


def test_the_status_reports_which_item_is_running(world: World) -> None:
    m = world.manager()
    assert m.status()["active"] == "" and m.status()["state"] == "idle"
    m.start("chat", "helper")
    until(lambda: m.status()["doneBytes"] > 0)
    assert m.status()["active"] == "chat" and m.status()["bytesPerSecond"] >= 0
    until(lambda: m.status()["active"] == "summary")
    m.wait(30)
    assert m.status()["active"] == ""


def test_what_the_log_records_has_no_path_of_the_home_folder(world: World, tmp_path: Path) -> None:
    from chatstore import sourcelog

    logs = tmp_path / "logs"
    sourcelog.configure(logs)
    try:
        m = world.manager()
        m.start("chat", "helper")
        m.wait(30)
    finally:
        sourcelog.configure(None)
    text = (logs / "downloads.log").read_text()
    assert "item.start" in text and "item.done" in text and "role=chat" in text and "role=summary" in text
    assert str(tmp_path) not in text and str(Path.home()) not in text and os.sep + "data" + os.sep not in text
