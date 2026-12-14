"""Delete an installed model, and whether the person chose the running one (C-333 S3, docs/plans/change-model.md 3.4, 3.5, 3.9)."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from collections.abc import Iterator
from pathlib import Path

import pytest

from chatstore import model_catalog, models_delete, models_routes, read_channel, sourcelog
from chatstore.db import Store
from chatstore.downloads_api import DownloadManager
from chatstore.models_installed import Manifest, make_entry, part
from chatstore.server import make_server

from test_downloads_api import Fake

GB = 1024**3
QWEN = "qwen4-35b-a3b.gguf"
MTP = "mtp-qwen4-35b-a3b.gguf"
SHARDS = ["gemma-4-12b-00001-of-00002.gguf", "gemma-4-12b-00002-of-00002.gguf"]
VISION = "mmproj-gemma-4-12b.gguf"


def gguf(path: Path, size: int = 64) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"GGUF" + b"x" * size)
    return path


def world(data: Path) -> Manifest:
    """The owner's Qwen4 (found, with its drafter, as a link to a file elsewhere), a two-part Gemma with a vision file (catalog) and a file the person chose (own)."""
    models = data / "models"
    gguf(data / "lm" / QWEN, 300)
    gguf(data / "lm" / MTP, 50)
    models.mkdir(parents=True, exist_ok=True)
    (models / QWEN).symlink_to(data / "lm" / QWEN)
    (models / MTP).symlink_to(data / "lm" / MTP)
    for name in (*SHARDS, VISION):
        gguf(models / name, 100)
    gguf(data / "mine" / "mine.gguf", 70)
    (models / "mine.gguf").symlink_to(data / "mine" / "mine.gguf")
    manifest = Manifest(data)
    manifest.save([
        make_entry("qwen4-35b-a3b", "Qwen4 35B A3B", "found", models, [QWEN], drafter=part(models, MTP)),
        make_entry("gemma-4-12b", "Gemma 4 12B", "catalog", models, SHARDS, vision=part(models, VISION, "a" * 64), verified=True, sha256={}),
        make_entry("mine", "mine", "own", models, ["mine.gguf"]),
    ])
    return manifest


def ids(data: Path) -> list[str]:
    return [str(e["id"]) for e in Manifest(data).entries()]


def active(data: Path, name: str) -> None:
    (data / "active-model.json").write_text(json.dumps({"model": str(data / "models" / name), "drafter": None, "vision": None}))


@pytest.fixture
def logs(tmp_path: Path) -> Iterator[Path]:
    folder = tmp_path / "logs"
    folder.mkdir()
    sourcelog.configure(folder)
    yield folder
    sourcelog.configure(None)


def delete(data: Path, ident: str, manager: DownloadManager | None = None) -> tuple[int, dict]:
    return models_routes.post(data, "delete", json.dumps({"id": ident}).encode(), manager)


# ---- delete ------------------------------------------------------------------------------------------------------------------------

def test_deleting_a_downloaded_model_removes_every_shard_and_its_vision_file_and_gives_the_bytes_back(tmp_path: Path, logs: Path) -> None:
    world(tmp_path)
    active(tmp_path, QWEN)
    sizes = sum((tmp_path / "models" / n).stat().st_size for n in (*SHARDS, VISION))
    status, body = delete(tmp_path, "gemma-4-12b")
    assert (status, body) == (200, {"freedBytes": sizes})
    assert [p.name for p in (tmp_path / "models").iterdir() if p.name.startswith(("gemma", "mmproj"))] == []
    assert ids(tmp_path) == ["qwen4-35b-a3b", "mine"]
    assert (tmp_path / "lm" / QWEN).exists()  # nothing else is touched
    line = (logs / "models.log").read_text()
    assert "delete" in line and "/" not in line.split("delete", 1)[1] and ".gguf" not in line  # ids and numbers only


def test_the_model_in_use_cannot_be_deleted_and_nothing_changes(tmp_path: Path) -> None:
    world(tmp_path)
    active(tmp_path, QWEN)
    before = (tmp_path / "models.json").read_bytes()
    status, body = delete(tmp_path, "qwen4-35b-a3b")
    assert status == 409 and body == {"error": models_delete.ACTIVE_WORDS}
    assert (tmp_path / "models.json").read_bytes() == before and (tmp_path / "models" / QWEN).is_symlink() and (tmp_path / "lm" / QWEN).exists()


def test_the_model_server_env_will_start_next_cannot_be_deleted_either(tmp_path: Path) -> None:
    world(tmp_path)
    (tmp_path / "server.env").write_text(f"CONTEXT=8192\nMODEL_FILE={SHARDS[0]}\n")  # nothing recorded as running yet
    status, body = delete(tmp_path, "gemma-4-12b")
    assert status == 409 and body == {"error": models_delete.NEXT_WORDS} and (tmp_path / "models" / SHARDS[0]).exists()


def test_a_model_that_is_still_downloading_cannot_be_deleted(tmp_path: Path) -> None:
    """Against the REAL DownloadManager (its status() puts the chat model's fields at the top level, the summary under `summary`): downloading it again counts."""
    manifest = world(tmp_path)
    catalog = model_catalog.entry("medium")
    assert catalog is not None
    names = [f.name for f in catalog.files]
    for name in names:
        gguf(tmp_path / "models" / name, 100)
    manifest.upsert(make_entry("medium", "Gemma 4 12B (catalog)", "catalog", tmp_path / "models", names, verified=True, sha256={}))
    fake = Fake()
    manager = DownloadManager(tmp_path / "models", fake, free_bytes=lambda: 10**13, ram_bytes=lambda: 64 * GB)
    try:
        manager.start("medium")
        assert fake.reported.wait(5) and manager.status()["state"] == "downloading"
        status, body = delete(tmp_path, "medium", manager)
        assert status == 409 and body == {"error": models_delete.DOWNLOADING_WORDS}
        assert "medium" in ids(tmp_path)
        assert delete(tmp_path, "mine", manager)[0] == 200  # another model is not held by it
        manager.pause()
        assert delete(tmp_path, "medium", manager)[0] == 409  # a paused download still owns its files
    finally:
        manager.cancel(True)
        fake.release.set()
        manager.wait(5)
    assert delete(tmp_path, "medium", manager)[0] == 200  # an idle queue does not block it


def test_deleting_your_own_file_removes_only_the_link(tmp_path: Path) -> None:
    world(tmp_path)
    active(tmp_path, QWEN)
    assert delete(tmp_path, "mine") == (200, {"freedBytes": 0})
    assert not (tmp_path / "models" / "mine.gguf").exists() and not (tmp_path / "models" / "mine.gguf").is_symlink()
    assert (tmp_path / "mine" / "mine.gguf").read_bytes().startswith(b"GGUF")  # the person's own file is untouched
    assert "mine" not in ids(tmp_path)


def test_a_found_model_loses_its_links_and_never_the_file_it_points_to(tmp_path: Path) -> None:
    world(tmp_path)
    active(tmp_path, SHARDS[0])
    assert delete(tmp_path, "qwen4-35b-a3b")[0] == 200
    assert not (tmp_path / "models" / QWEN).is_symlink() and not (tmp_path / "models" / MTP).is_symlink()
    assert (tmp_path / "lm" / QWEN).exists() and (tmp_path / "lm" / MTP).exists()


def test_a_plain_file_someone_put_in_models_by_hand_is_not_deleted(tmp_path: Path) -> None:
    models = tmp_path / "models"
    gguf(models / "dropped.gguf")
    Manifest(tmp_path).save([make_entry("dropped", "dropped", "found", models, ["dropped.gguf"])])
    status, body = delete(tmp_path, "dropped")
    assert status == 409 and body == {"error": models_delete.MANUAL_WORDS}
    assert (models / "dropped.gguf").exists() and ids(tmp_path) == ["dropped"]


def test_a_file_another_installed_model_also_lists_is_kept(tmp_path: Path) -> None:
    world(tmp_path)
    active(tmp_path, QWEN)
    manifest = Manifest(tmp_path)
    entries = manifest.entries()
    entries.append(make_entry("gemma-4-12b-b", "Gemma again", "catalog", tmp_path / "models", ["other.gguf"], vision=part(tmp_path / "models", VISION), verified=True))
    manifest.save(entries)
    assert delete(tmp_path, "gemma-4-12b")[0] == 200
    assert (tmp_path / "models" / VISION).exists()  # the other model still has its vision file
    assert not (tmp_path / "models" / SHARDS[1]).exists()  # a part only the deleted model had is gone


def test_a_model_file_another_installed_model_also_lists_is_refused_with_a_sentence(tmp_path: Path) -> None:
    world(tmp_path)
    active(tmp_path, QWEN)
    manifest = Manifest(tmp_path)
    manifest.save([*manifest.entries(), make_entry("gemma-4-12b-b", "Gemma again", "catalog", tmp_path / "models", [SHARDS[0]], verified=True)])
    assert delete(tmp_path, "gemma-4-12b") == (409, {"error": "Gemma again still uses this file. Delete it first."})
    assert (tmp_path / "models" / SHARDS[1]).exists()


def test_an_unknown_id_and_a_bad_body_are_plain_refusals(tmp_path: Path) -> None:
    world(tmp_path)
    assert delete(tmp_path, "nope") == (404, {"error": models_delete.NOT_FOUND_WORDS})
    assert models_routes.post(tmp_path, "delete", b"not json", None)[0] == 400
    assert models_routes.post(tmp_path, "delete", b'{"id": 7}', None)[0] == 400
    assert models_routes.post(tmp_path, "delete", b"[]", None)[0] == 400
    assert models_routes.post(tmp_path, "switch", b"{}", None)[0] == 404
    assert len(ids(tmp_path)) == 3


def test_a_manifest_from_a_newer_margin_is_not_overwritten_by_a_delete(tmp_path: Path) -> None:
    (tmp_path / "models.json").write_text(json.dumps({"version": 99, "entries": []}))
    assert delete(tmp_path, "anything")[0] == 404
    assert json.loads((tmp_path / "models.json").read_text())["version"] == 99


# ---- whether the person chose the running model ----------------------------------------------------------------------------------

def test_the_route_says_whether_the_person_chose_the_running_model(tmp_path: Path) -> None:
    world(tmp_path)
    active(tmp_path, QWEN)
    status, body = models_routes.get(tmp_path, ["api", "models"])
    assert status == 200 and body["active"]["chosen"] is False  # nothing set MODEL_FILE: run.sh found it
    (tmp_path / "server.env").write_text(f"MODEL_FILE={QWEN}\n")
    assert models_routes.get(tmp_path, ["api", "models"])[1]["active"]["chosen"] is True


# ---- through the real server ---------------------------------------------------------------------------------------------------

class Api:
    def __init__(self, data: Path) -> None:
        self.server = make_server(Store(":memory:"), tree_background=False, allowed_origins={"http://app.local"}, data_root=data, downloads=DownloadManager(data / "models", Fake()))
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


@pytest.fixture
def api(tmp_path: Path) -> Iterator[Api]:
    world(tmp_path)
    active(tmp_path, QWEN)
    made = Api(tmp_path)
    yield made
    made.server.shutdown()


def test_the_delete_route_needs_the_page_token_and_refuses_the_read_channel(api: Api, tmp_path: Path) -> None:
    assert api.call("POST", "/api/models/delete", {"id": "gemma-4-12b"})[0] == 403
    assert api.call("POST", "/api/models/delete", {"id": "gemma-4-12b"}, {"x-margin-ui": "wrong"})[0] == 403
    assert api.call("POST", "/api/models/delete", {"id": "gemma-4-12b"}, {"x-margin-ui": api.token, "x-margin-access": "read"}) == (403, {"error": read_channel.REFUSED_TEXT})
    assert (tmp_path / "models" / SHARDS[0]).exists()  # none of those deleted anything
    assert api.call("POST", "/api/models/delete", {"id": "gemma-4-12b"}, {"x-margin-ui": api.token})[0] == 200
    assert not (tmp_path / "models" / SHARDS[0]).exists()


def test_the_server_refuses_to_delete_the_running_model_with_the_sentence(api: Api) -> None:
    status, body = api.call("POST", "/api/models/delete", {"id": "qwen4-35b-a3b"}, {"x-margin-ui": api.token})
    assert status == 409 and body["error"] == models_delete.ACTIVE_WORDS
