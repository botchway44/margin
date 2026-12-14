"""A model that is running, or that the next start will use, is never deleted, however its file is named (docs/plans/change-model.md 3.5; review of S3)."""

from __future__ import annotations

import json
from contextlib import contextmanager
from pathlib import Path
from collections.abc import Iterator

import pytest

from chatstore import models_delete, models_routes
from chatstore.models_installed import Entry, Manifest, make_entry, part

from test_models_delete import delete, gguf


def save(data: Path, *entries: Entry) -> Manifest:
    manifest = Manifest(data)
    manifest.save(list(entries))
    return manifest


def test_a_found_model_with_an_unsafe_name_is_still_the_one_in_use(tmp_path: Path) -> None:
    models = tmp_path / "models"
    models.mkdir()
    real = gguf(tmp_path / "lm" / "My Model.gguf", 200)
    (models / "My_Model.gguf").symlink_to(real)  # Margin links it under a safe name
    save(tmp_path, make_entry("my-model", "My Model", "found", models, ["My_Model.gguf"]))
    (tmp_path / "active-model.json").write_text(json.dumps({"model": str(real), "drafter": None, "vision": None}))  # run.sh started the real file
    status, body = models_routes.get(tmp_path, ["api", "models"])
    assert status == 200 and body["active"]["id"] == "my-model"  # the page can say "In use"
    code, answer = delete(tmp_path, "my-model")
    assert code == 409 and answer["error"] == models_delete.ACTIVE_WORDS
    assert (models / "My_Model.gguf").is_symlink() and [e["id"] for e in Manifest(tmp_path).entries()] == ["my-model"]


def test_the_drafter_of_the_running_model_is_never_deleted_with_another_model(tmp_path: Path) -> None:
    models = tmp_path / "models"
    gguf(models / "r.gguf", 100)
    gguf(models / "x.gguf", 100)
    gguf(models / "mtp.gguf", 50)
    save(tmp_path,
         make_entry("r", "R", "catalog", models, ["r.gguf"], verified=True, sha256={}),  # the running model's entry does not list the drafter it was started with
         make_entry("x", "X", "catalog", models, ["x.gguf"], drafter=part(models, "mtp.gguf", "b" * 64), verified=True, sha256={}))
    (tmp_path / "server.env").write_text("MODEL_FILE=r.gguf\nMTP_FILE=mtp.gguf\n")
    (tmp_path / "active-model.json").write_text(json.dumps({"model": str(models / "r.gguf"), "drafter": str(models / "mtp.gguf"), "vision": None}))
    code, answer = delete(tmp_path, "x")
    assert code == 409 and answer["error"] == models_delete.PART_WORDS
    assert (models / "mtp.gguf").exists() and (models / "x.gguf").exists()


def test_the_drafter_server_env_will_start_next_is_never_deleted_either(tmp_path: Path) -> None:
    models = tmp_path / "models"
    gguf(models / "x.gguf", 100)
    gguf(models / "mtp.gguf", 50)
    save(tmp_path, make_entry("x", "X", "catalog", models, ["x.gguf"], drafter=part(models, "mtp.gguf", "b" * 64), verified=True, sha256={}))
    (tmp_path / "server.env").write_text("MODEL_FILE=other.gguf\nMTP_FILE=mtp.gguf\n")
    code, answer = delete(tmp_path, "x")
    assert code == 409 and answer["error"] == models_delete.NEXT_WORDS and (models / "mtp.gguf").exists()


def test_a_name_typed_in_another_case_is_the_same_file_on_a_mac(tmp_path: Path) -> None:
    models = tmp_path / "models"
    gguf(models / "a.gguf", 100)
    save(tmp_path, make_entry("a", "A", "catalog", models, ["a.gguf"], verified=True, sha256={}))
    (tmp_path / "server.env").write_text("MODEL_FILE=A.gguf\n")  # run.sh starts "A.gguf", which on a Mac's disk is a.gguf
    code, answer = delete(tmp_path, "a")
    assert code == 409 and answer["error"] == models_delete.NEXT_WORDS and (models / "a.gguf").exists()


def _switch(data: Path, state: str) -> None:
    def side(ident: str, name: str) -> dict[str, object]:
        return {"id": ident, "label": ident, "keys": {"MODEL_FILE": name}}

    (data / "switch.json").write_text(json.dumps({"version": 1, "state": state, "at": 0, "from": side("a", "a.gguf"), "to": side("b", "b.gguf"), "reason": "", "seen": False}))


@pytest.mark.parametrize("victim", ["a", "b"])
def test_neither_side_of_a_switch_that_is_still_pending_can_be_deleted(tmp_path: Path, victim: str) -> None:
    models = tmp_path / "models"
    for name in ("a.gguf", "b.gguf"):
        gguf(models / name, 100)
    save(tmp_path, *(make_entry(i, i, "catalog", models, [f"{i}.gguf"], verified=True, sha256={}) for i in ("a", "b")))
    _switch(tmp_path, "pending")
    code, answer = delete(tmp_path, victim)
    assert code == 409 and answer["error"] == models_delete.SWITCH_WORDS and (models / f"{victim}.gguf").exists()
    _switch(tmp_path, "rolled-back")  # once the switch has ended nothing holds the model
    assert delete(tmp_path, victim)[0] == 200 and not (models / f"{victim}.gguf").exists()


def test_delete_takes_its_locks_in_the_order_the_switch_does_and_unlinks_inside_them(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    models = tmp_path / "models"
    gguf(models / "a.gguf", 100)
    save(tmp_path, make_entry("a", "A", "catalog", models, ["a.gguf"], verified=True, sha256={}))
    seen: list[str] = []
    real = models_delete.env_lock

    @contextmanager
    def spy(path: Path) -> Iterator[None]:
        seen.append(path.name)
        with real(path):
            yield
            seen.append(f"end {path.name}")

    monkeypatch.setattr(models_delete, "env_lock", spy)
    original = models_delete.remove_files

    def removing(models_dir: Path, entry: Entry, others: list[Entry]) -> tuple[int, str | None]:
        seen.append("unlink")
        return original(models_dir, entry, others)

    monkeypatch.setattr(models_delete, "remove_files", removing)
    assert delete(tmp_path, "a")[0] == 200
    assert seen == ["switch.json", "server.env", "models.json", "unlink", "end models.json", "end server.env", "end switch.json"]
