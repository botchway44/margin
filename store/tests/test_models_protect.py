"""A model that is running, or that the next start will use, is never deleted, however its file is named (docs/plans/change-model.md 3.5; review of S3)."""

from __future__ import annotations

import json
from contextlib import contextmanager
from pathlib import Path
from collections.abc import Iterator

import pytest

from chatstore import models_delete, models_routes
from chatstore.models_installed import Entry, Manifest, make_entry, part

from test_models_delete import Api, delete, gguf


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

    def removing(models_dir: Path, entry: Entry, others: list[Entry]) -> tuple[int, list[str], str | None]:
        seen.append("unlink")
        return original(models_dir, entry, others)

    monkeypatch.setattr(models_delete, "remove_files", removing)
    assert delete(tmp_path, "a")[0] == 200
    assert seen == ["switch.json", "server.env", "models.json", "unlink", "end models.json", "end server.env", "end switch.json"]


def test_a_refused_file_stops_the_whole_delete_before_any_link_is_removed(tmp_path: Path) -> None:
    models = tmp_path / "models"
    real = gguf(tmp_path / "lm" / "m.gguf", 100)
    (models).mkdir()
    (models / "m.gguf").symlink_to(real)  # a found model outside models/ gets a link...
    gguf(models / "mtp.gguf", 50)  # ...and its drafter is a plain file somebody put in models/
    save(tmp_path, make_entry("m", "M", "found", models, ["m.gguf"], drafter=part(models, "mtp.gguf", "b" * 64)))
    code, answer = delete(tmp_path, "m")
    assert code == 409 and answer["error"] == models_delete.MANUAL_WORDS
    assert (models / "m.gguf").is_symlink() and (models / "mtp.gguf").exists() and [e["id"] for e in Manifest(tmp_path).entries()] == ["m"]


def test_a_file_that_cannot_be_removed_gives_a_sentence_and_the_list_matches_the_disk(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    models = tmp_path / "models"
    names = ["g-00001-of-00002.gguf", "g-00002-of-00002.gguf"]
    for n in names:
        gguf(models / n, 100)
    save(tmp_path, make_entry("g", "G", "catalog", models, names, verified=True, sha256={}))
    real_unlink = Path.unlink

    def failing(self: Path, missing_ok: bool = False) -> None:
        if self.name == names[1]:
            raise PermissionError("locked")
        real_unlink(self, missing_ok)

    monkeypatch.setattr(Path, "unlink", failing)
    code, answer = delete(tmp_path, "g")
    assert code == 409 and answer["error"] == models_delete.STUCK_WORDS
    assert not (models / names[0]).exists() and (models / names[1]).exists()  # the first part went, the model file with it...
    assert Manifest(tmp_path).entries() == []  # ...so it is no longer listed as a model


def test_a_failure_before_the_model_file_goes_keeps_the_model_listed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    models = tmp_path / "models"
    gguf(models / "g.gguf", 100)
    save(tmp_path, make_entry("g", "G", "catalog", models, ["g.gguf"], verified=True, sha256={}))
    monkeypatch.setattr(Path, "unlink", lambda self, missing_ok=False: (_ for _ in ()).throw(PermissionError("locked")))
    code, answer = delete(tmp_path, "g")
    assert code == 409 and answer["error"] == models_delete.STUCK_WORDS and [e["id"] for e in Manifest(tmp_path).entries()] == ["g"]


def test_the_delete_route_uses_the_server_env_the_rest_of_margin_uses(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    models = tmp_path / "models"
    gguf(models / "a.gguf", 100)
    save(tmp_path, make_entry("a", "A", "catalog", models, ["a.gguf"], verified=True, sha256={}))
    elsewhere = tmp_path / "elsewhere" / "server.env"
    elsewhere.parent.mkdir()
    elsewhere.write_text("MODEL_FILE=a.gguf\n")
    monkeypatch.setenv("SERVER_ENV", str(elsewhere))
    api = Api(tmp_path)
    try:
        status, body = api.call("POST", "/api/models/delete", {"id": "a"}, {"x-margin-ui": api.token})
    finally:
        api.server.shutdown()
    assert status == 409 and body["error"] == models_delete.NEXT_WORDS and (models / "a.gguf").exists()


def test_deleting_a_downloaded_model_keeps_a_file_a_found_models_link_points_to(tmp_path: Path) -> None:
    models = tmp_path / "models"
    gguf(models / "shared.gguf", 100)
    gguf(models / "a.gguf", 100)
    (models / "b-link.gguf").symlink_to(models / "shared.gguf")
    save(tmp_path, make_entry("a", "A", "catalog", models, ["a.gguf", "shared.gguf"], verified=True, sha256={}), make_entry("b", "B", "found", models, ["b-link.gguf"]))
    assert delete(tmp_path, "a")[0] == 200
    assert (models / "shared.gguf").exists() and not (models / "a.gguf").exists()  # B's link would dangle otherwise


def test_nothing_is_deleted_while_the_record_of_what_runs_cannot_be_read(tmp_path: Path) -> None:
    models = tmp_path / "models"
    gguf(models / "a.gguf", 100)
    save(tmp_path, make_entry("a", "A", "catalog", models, ["a.gguf"], verified=True, sha256={}))
    (tmp_path / "active-model.json").write_text("{not json")
    code, answer = delete(tmp_path, "a")
    assert code == 409 and answer["error"] == models_delete.UNKNOWN_WORDS and (models / "a.gguf").exists()
