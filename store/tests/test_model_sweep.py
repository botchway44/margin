"""Sweep B follow-ups for the change-model work: delete races and case (C-340), the switch/download race and behavioural download guards (C-344)."""

from __future__ import annotations

from pathlib import Path

import pytest

from chatstore import models_delete, models_migrate, model_env
from chatstore.model_catalog import CatalogEntry, CatalogFile
from chatstore.model_switch import ModelSwitch, SwitchRefused
from chatstore.models_installed import Manifest, make_entry

from test_model_switch import Served, World, same_but_key_order, gguf as switch_gguf, served, world  # noqa: F401  (the fixture)
from test_models_delete import gguf


def entry_of(*names: str) -> CatalogEntry:
    files = tuple(CatalogFile(n, 4, "0" * 64) for n in names)
    return CatalogEntry("t", "Test model", "chat", "alt", "x/y", "MIT", 8192, files, None, None)


# ---- C-340 -------------------------------------------------------------------------------------------------------------------------

def test_a_catalog_download_whose_file_was_deleted_meanwhile_binds_nothing_and_lists_nothing(tmp_path: Path) -> None:
    """The download finished, then a delete removed its file before it was recorded: server.env must never name a file that is not there."""
    (tmp_path / "server.env").write_text("MODEL_FILE=old.gguf\n")
    (tmp_path / "models").mkdir()  # m.gguf is gone
    models_migrate.record_catalog(tmp_path, entry_of("m.gguf"))
    assert (tmp_path / "server.env").read_text() == "MODEL_FILE=old.gguf\n"
    assert Manifest(tmp_path).entries() == []


def test_a_catalog_download_with_a_missing_second_shard_is_not_recorded(tmp_path: Path) -> None:
    gguf(tmp_path / "models" / "a-00001-of-00002.gguf")
    models_migrate.record_catalog(tmp_path, entry_of("a-00001-of-00002.gguf", "a-00002-of-00002.gguf"))
    assert model_env.read_bound(tmp_path / "server.env") == {} and Manifest(tmp_path).entries() == []


def test_a_file_another_model_lists_in_other_letter_case_is_kept_by_a_delete(tmp_path: Path) -> None:
    models = tmp_path / "models"
    for name in ("a.gguf", "Shared.gguf"):
        gguf(models / name)
    Manifest(tmp_path).save([
        make_entry("a", "A", "catalog", models, ["a.gguf", "Shared.gguf"], verified=True, sha256={}),
        make_entry("b", "B", "catalog", models, ["b.gguf", "shared.gguf"], verified=True, sha256={}),
    ])
    _, removed, sentence = models_delete.remove_files(models, Manifest(tmp_path).entries()[0], Manifest(tmp_path).entries()[1:])
    assert sentence is None and removed == ["a.gguf"]
    assert (models / "Shared.gguf").exists()


def test_a_link_another_model_lists_in_other_letter_case_is_kept(tmp_path: Path) -> None:
    models = tmp_path / "models"
    target = gguf(tmp_path / "lm" / "x.gguf")
    models.mkdir(exist_ok=True)
    (models / "Link.gguf").symlink_to(target)
    Manifest(tmp_path).save([make_entry("a", "A", "found", models, ["Link.gguf"]), make_entry("b", "B", "found", models, ["link.gguf"])])
    mine, others = Manifest(tmp_path).entries()[0], Manifest(tmp_path).entries()[1:]
    assert models_delete.remove_files(models, mine, others) == (0, [], None)
    assert (models / "Link.gguf").is_symlink()


# ---- C-344 -------------------------------------------------------------------------------------------------------------------------

def test_a_download_that_starts_right_after_the_check_withdraws_the_switch(world: World) -> None:  # noqa: F811
    """downloading() is asked before the locks and asked AGAIN once the record is written: a download that began in between puts everything back, silently."""
    answers = iter([False, True])
    before = world.env.read_bytes()
    switch = world.switch(downloading=lambda: next(answers))
    with pytest.raises(SwitchRefused) as info:
        switch.prepare("new")
    assert info.value.status == 409 and "downloading" in info.value.words
    assert same_but_key_order(world.env.read_bytes(), before) and not (world.data / "switch.json").exists()
    assert switch.pending() is False


def test_the_second_look_is_made_without_any_file_lock_held(world: World) -> None:  # noqa: F811
    held: list[bool] = []

    def downloading() -> bool:
        held.append((world.data / "switch.json.lock").exists() or world.env.with_name(world.env.name + ".lock").exists())
        return False

    world.switch(downloading=downloading).prepare("new")
    assert len(held) == 2 and held == [False, False]


def post(served: Served, path: str, body: dict | None = None) -> tuple[int, dict]:
    return served.send("POST", path, body or {}, page=True)


def test_over_http_a_download_start_resume_summary_or_own_file_is_409_while_a_switch_is_pending(world: World, served: Served) -> None:  # noqa: F811
    from chatstore import model_catalog

    chat = next(e.id for e in model_catalog.CATALOG if e.role == "chat")
    summary = next(e.id for e in model_catalog.CATALOG if e.role == "summary")
    other = world.data / "own.gguf"
    switch_gguf(other)
    assert served.send("POST", "/api/models/switch", {"id": "new"}, page=True, desktop=True)[0] == 200
    env_before = world.env.read_bytes()
    for path, body in (("/api/downloads/start", {"id": chat}), ("/api/downloads/start", {"id": chat, "use": False}), ("/api/downloads/start-summary", {"id": summary}),
                       ("/api/downloads/resume", {}), ("/api/downloads/use-file", {"path": str(other)})):
        status, answer = post(served, path, body)
        assert status == 409 and "changing the chat model" in answer["error"], (path, status, answer)
    assert world.env.read_bytes() == env_before
    served.send("POST", "/api/models/switch/rollback", {"reason": "exited"}, page=True, desktop=True)
    assert post(served, "/api/downloads/start", {"id": "nope"})[0] == 400  # not blocked any more: the usual answer for an id that is not a choice


# ---- review follow-ups -------------------------------------------------------------------------------------------------------------

def test_record_catalog_says_whether_it_recorded(tmp_path: Path) -> None:
    (tmp_path / "models").mkdir()
    assert models_migrate.record_catalog(tmp_path, entry_of("m.gguf")) is False
    gguf(tmp_path / "models" / "m.gguf")
    assert models_migrate.record_catalog(tmp_path, entry_of("m.gguf")) is True


def test_a_models_screen_download_whose_file_is_gone_is_a_failure_not_a_success(tmp_path: Path) -> None:
    from chatstore.downloads_api import DownloadManager, Item

    manager = DownloadManager(tmp_path / "models")
    item = Item("chat", entry_of("m.gguf"), tmp_path / "models", use=False)
    assert manager._name_the_file(item) is False  # m.gguf is not there


def test_a_withdraw_that_cannot_restore_server_env_leaves_the_switch_pending(world: World, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    answers = iter([False, True])

    def broken(path: Path, values: dict) -> None:
        raise OSError("disk")

    monkeypatch.setattr(model_env, "restore", broken)
    switch = world.switch(downloading=lambda: next(answers))
    with pytest.raises(SwitchRefused):
        switch.prepare("new")
    assert switch.pending() is True  # server.env still names the new model: never "rolled back" over it
    monkeypatch.undo()
    assert switch.rollback("cancelled")["state"] == "rolled-back"  # the usual recovery puts the old values back
    assert model_env.read_bound(world.env)["MODEL_FILE"] == "old.gguf"
