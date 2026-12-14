"""models.json, the bound drafter and vision keys, the migration of an older install, and GET /api/models (C-333 S2, docs/plans/change-model.md 3.3 to 3.5, 3.9)."""

from __future__ import annotations

import json
import os
import re
import threading
import urllib.request
from collections.abc import Iterator
from pathlib import Path

import pytest

from chatstore import model_catalog, model_env, models_migrate, models_routes, sourcelog
from chatstore.db import Store
from chatstore.downloads_api import DownloadManager
from chatstore.firstrun_state import FirstRun
from chatstore.model_catalog import CatalogEntry, CatalogFile
from chatstore.models_installed import Manifest
from chatstore.server import make_server

from test_downloads_api import Fake

SHARDS = [f"Qwen4-35B-A3B-Q4_K_M-{n:05d}-of-00003.gguf" for n in (1, 2, 3)]
DRAFTER = "mtp-Qwen4-35B-A3B-Q4_0.gguf"
ONE = CatalogFile("m.gguf", 4, "0" * 64)


def gguf(path: Path, body: bytes = b"GGUF") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)
    return path


def owner_layout(data: Path) -> Path:
    for name in (*SHARDS, DRAFTER):
        gguf(data / "models" / name)
    return data / "models"


@pytest.fixture
def logs(tmp_path: Path) -> Iterator[Path]:
    folder = tmp_path / "logs"
    folder.mkdir()
    sourcelog.configure(folder)
    yield folder
    sourcelog.configure(None)


def env_lines(data: Path) -> list[str]:
    return (data / "server.env").read_text().splitlines()


# ---- the catalog --------------------------------------------------------------------------------------------------------------------

def test_catalog_drafter_and_vision_are_real_named_files_with_a_checksum() -> None:
    bound = [(e.id, e.drafter, e.vision) for e in model_catalog.CATALOG if e.drafter or e.vision]
    assert {i for i, _, _ in bound} == {"small", "medium", "large", "xl"}  # the Qwen3 repos have no mtp or mmproj file: nothing is invented for them
    for _, drafter, vision in bound:
        assert drafter is not None and drafter.name.startswith("mtp-") and drafter.name.endswith(".gguf")
        assert vision is not None and vision.name.startswith("mmproj-") and vision.name.endswith(".gguf")
        for f in (drafter, vision):
            assert f.bytes > 0 and re.fullmatch(r"[0-9a-f]{64}", f.sha256)


def test_the_owner_model_has_its_drafter_from_its_own_repo() -> None:
    xl = model_catalog.entry("xl")
    assert xl is not None and xl.drafter is not None and xl.drafter.name == DRAFTER and xl.repo == "ggml-org/Qwen4-35B-A3B-GGUF"
    assert xl.bytes == sum(f.bytes for f in xl.files)  # the extra files do not change the chat model's own size, so first run's fit rule is unchanged


# ---- the keys: written together, absent means removed -------------------------------------------------------------------------------

def test_bind_writes_all_three_keys_and_keeps_every_other_line(tmp_path: Path) -> None:
    env = tmp_path / "server.env"
    env.write_text("CONTEXT=8192\nMODEL_FILE=old.gguf\nMTP_FILE=mtp-old.gguf\nSUMMARY_FILE=s.gguf\n")
    model_env.bind(env, "new.gguf", "mtp-new.gguf", "mmproj-new.gguf")
    assert env.read_text().splitlines() == ["CONTEXT=8192", "MODEL_FILE=new.gguf", "MTP_FILE=mtp-new.gguf", "SUMMARY_FILE=s.gguf", "MMPROJ_FILE=mmproj-new.gguf"]  # a key keeps its place


def test_bind_removes_a_key_the_new_model_does_not_have(tmp_path: Path) -> None:
    env = tmp_path / "server.env"
    env.write_text("MODEL_FILE=old.gguf\nMTP_FILE=mtp-old.gguf\nMMPROJ_FILE=mmproj-old.gguf\nCONTEXT=8192\n")
    model_env.bind(env, "new.gguf")
    assert env.read_text().splitlines() == ["MODEL_FILE=new.gguf", "CONTEXT=8192"]
    assert model_env.read_bound(env) == {"MODEL_FILE": "new.gguf"}


@pytest.mark.parametrize("bad", ["../x.gguf", "a/b.gguf", "x.txt", "a b.gguf", ".hidden.gguf"])
def test_bind_refuses_an_unsafe_name_and_writes_nothing(tmp_path: Path, bad: str) -> None:
    env = tmp_path / "server.env"
    env.write_text("MODEL_FILE=old.gguf\n")
    for args in ((bad, None, None), ("new.gguf", bad, None), ("new.gguf", None, bad)):
        with pytest.raises(ValueError):
            model_env.bind(env, *args)
    assert env.read_text() == "MODEL_FILE=old.gguf\n"


def test_the_first_line_of_a_key_wins_like_run_sh(tmp_path: Path) -> None:
    env = tmp_path / "server.env"
    env.write_text("MTP_FILE=../bad.gguf\nMTP_FILE=first.gguf\nMTP_FILE=second.gguf\n")
    assert model_env.read_bound(env) == {"MTP_FILE": "first.gguf"}


# ---- the manifest ----------------------------------------------------------------------------------------------------------------------

def test_no_manifest_means_no_models_and_nothing_is_created(tmp_path: Path) -> None:
    assert Manifest(tmp_path).entries() == [] and not (tmp_path / "models.json").exists()


@pytest.mark.parametrize("damage", ["not json{", "[]", '{"version": 1, "entries": [{"id": "x"}]}',
                                    '{"version": 1, "entries": [{"id": "a", "label": "a", "source": "own", "files": ["../x.gguf"], "bytes": 1, "verified": false}]}'])
def test_a_damaged_manifest_is_rebuilt_from_a_scan_never_trusted(tmp_path: Path, logs: Path, damage: str) -> None:
    models = owner_layout(tmp_path)
    (tmp_path / "models.json").write_text(damage)
    (tmp_path / "server.env").write_text(f"MODEL_FILE={SHARDS[0]}\nMTP_FILE={DRAFTER}\n")
    Manifest(tmp_path).repair()
    entries = Manifest(tmp_path).entries()
    assert [e["files"] for e in entries] == [SHARDS]  # one model: the shards after the first and the drafter are not models of their own
    assert entries[0]["source"] == "found" and entries[0]["verified"] is False and entries[0]["drafter"] == {"name": DRAFTER, "bytes": 4, "verified": False}
    assert entries[0]["bytes"] == 12 and json.loads((tmp_path / "models.json").read_text())["entries"] == entries  # and written back
    assert "manifest.rebuilt entries=1" in (logs / "models.log").read_text()
    assert models.is_dir()


def test_the_manifest_file_is_private_and_leaves_no_temp_file(tmp_path: Path) -> None:
    Manifest(tmp_path).upsert({"id": "a", "label": "a", "source": "own", "files": ["a.gguf"], "bytes": 1, "verified": False})
    assert (os.stat(tmp_path / "models.json").st_mode & 0o777) == 0o600
    assert not [p for p in tmp_path.iterdir() if p.name.startswith("models.json.")]


# ---- the migration of an older install --------------------------------------------------------------------------------------------------

def test_an_install_with_model_file_and_a_drafter_beside_it_keeps_the_drafter(tmp_path: Path, logs: Path) -> None:
    owner_layout(tmp_path)
    (tmp_path / "server.env").write_text(f"CONTEXT=8192\nMODEL_FILE={SHARDS[0]}\n")
    assert models_migrate.migrate(tmp_path) is True
    assert env_lines(tmp_path) == ["CONTEXT=8192", f"MODEL_FILE={SHARDS[0]}", f"MTP_FILE={DRAFTER}"]  # no MMPROJ_FILE: there is no vision file in this layout
    (entry,) = Manifest(tmp_path).entries()
    assert entry["id"] == "xl" and entry["label"] == "Qwen4 35B A3B" and entry["source"] == "found" and entry["verified"] is False
    assert entry["files"] == SHARDS and entry["drafter"] == {"name": DRAFTER, "bytes": 4, "verified": False} and "vision" not in entry
    assert "migrate.ok drafter=1 vision=0" in (logs / "models.log").read_text()


def test_the_migration_picks_the_same_file_the_old_search_picked(tmp_path: Path) -> None:
    models = tmp_path / "models"
    gguf(models / "m.gguf")
    for name in ("mtp-b.gguf", "MTP-a.gguf", "mtp-a.gguf", "mmproj-z.gguf", "mmproj-b.gguf"):
        gguf(models / name)
    (tmp_path / "server.env").write_text("MODEL_FILE=m.gguf\n")
    models_migrate.migrate(tmp_path)
    assert model_env.read_bound(tmp_path / "server.env") == {"MODEL_FILE": "m.gguf", "MTP_FILE": "MTP-a.gguf", "MMPROJ_FILE": "mmproj-b.gguf"}  # `find | sort`: byte order


def test_the_migration_runs_once(tmp_path: Path) -> None:
    owner_layout(tmp_path)
    (tmp_path / "server.env").write_text(f"MODEL_FILE={SHARDS[0]}\n")
    models_migrate.migrate(tmp_path)
    gguf(tmp_path / "models" / "mtp-new-arrival.gguf")  # a file added later is NOT paired with the model
    assert models_migrate.migrate(tmp_path) is False
    assert model_env.read_bound(tmp_path / "server.env")["MTP_FILE"] == DRAFTER


def test_no_model_file_means_nothing_is_migrated(tmp_path: Path) -> None:
    owner_layout(tmp_path)
    (tmp_path / "server.env").write_text("CONTEXT=8192\n")
    assert models_migrate.migrate(tmp_path) is False
    assert not (tmp_path / "models.json").exists() and env_lines(tmp_path) == ["CONTEXT=8192"]


def test_a_model_file_that_is_gone_migrates_nothing(tmp_path: Path) -> None:
    gguf(tmp_path / "models" / "mtp-x.gguf")
    (tmp_path / "server.env").write_text("MODEL_FILE=gone.gguf\n")
    assert models_migrate.migrate(tmp_path) is False and not (tmp_path / "models.json").exists()


def test_a_model_without_neighbours_still_gets_a_manifest_so_it_is_not_searched_again(tmp_path: Path) -> None:
    gguf(tmp_path / "models" / "m.gguf")
    (tmp_path / "server.env").write_text("MODEL_FILE=m.gguf\n")
    assert models_migrate.migrate(tmp_path) is False
    assert [e["files"] for e in Manifest(tmp_path).entries()] == [["m.gguf"]] and env_lines(tmp_path) == ["MODEL_FILE=m.gguf"]


def test_a_drafter_beside_the_model_with_an_unusable_name_is_left_out(tmp_path: Path) -> None:
    gguf(tmp_path / "models" / "m.gguf")
    gguf(tmp_path / "models" / "mtp with space.gguf")
    (tmp_path / "server.env").write_text("MODEL_FILE=m.gguf\n")
    models_migrate.migrate(tmp_path)
    assert env_lines(tmp_path) == ["MODEL_FILE=m.gguf"]


def test_the_command_run_sh_calls_exits_0_and_never_raises(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    owner_layout(tmp_path)
    (tmp_path / "server.env").write_text(f"MODEL_FILE={SHARDS[0]}\n")
    assert models_migrate.main(["x", str(tmp_path)]) == 0 and (tmp_path / "models.json").exists()
    assert capsys.readouterr().out.strip() == "bound"  # the one word run.sh reads
    assert models_migrate.main(["x"]) == 2


# ---- what is recorded when something is installed -----------------------------------------------------------------------------------------

def entry_with(drafter: CatalogFile | None, vision: CatalogFile | None) -> CatalogEntry:
    return CatalogEntry("t", "Test model", "chat", "alt", "x/y", "MIT", 8192, (ONE,), drafter, vision)


def test_a_finished_catalog_download_binds_its_files_and_removes_the_old_models_keys(tmp_path: Path) -> None:
    models = tmp_path / "models"
    gguf(models / "m.gguf")
    gguf(models / "mtp-t.gguf")
    (tmp_path / "server.env").write_text("CONTEXT=8192\nMODEL_FILE=old.gguf\nMTP_FILE=mtp-old.gguf\nMMPROJ_FILE=mmproj-old.gguf\n")
    models_migrate.record_catalog(tmp_path, entry_with(CatalogFile("mtp-t.gguf", 4, "1" * 64), CatalogFile("mmproj-t.gguf", 4, "2" * 64)))
    assert env_lines(tmp_path) == ["CONTEXT=8192", "MODEL_FILE=m.gguf", "MTP_FILE=mtp-t.gguf"]  # vision is not on disk, so no key: nothing points at a missing file
    (item,) = Manifest(tmp_path).entries()
    assert item["source"] == "catalog" and item["verified"] is True and item["sha256"] == {"m.gguf": "0" * 64}
    assert item["drafter"] == {"name": "mtp-t.gguf", "bytes": 4, "verified": False} and "vision" not in item  # on disk, but nothing checked it: no sha256 is claimed (S5 verifies)
    assert "1" * 64 not in (tmp_path / "models.json").read_text()


def test_a_model_without_a_drafter_removes_the_old_one_never_keeps_it(tmp_path: Path) -> None:
    gguf(tmp_path / "models" / "m.gguf")
    (tmp_path / "server.env").write_text("MODEL_FILE=old.gguf\nMTP_FILE=mtp-old.gguf\n")
    models_migrate.record_catalog(tmp_path, entry_with(None, None))
    assert env_lines(tmp_path) == ["MODEL_FILE=m.gguf"]


def test_a_catalog_download_does_not_adopt_a_file_that_merely_sits_beside_it(tmp_path: Path) -> None:
    gguf(tmp_path / "models" / "m.gguf")
    gguf(tmp_path / "models" / "mtp-someone-else.gguf")
    models_migrate.record_catalog(tmp_path, entry_with(None, None))
    assert model_env.read_bound(tmp_path / "server.env") == {"MODEL_FILE": "m.gguf"}


def test_the_download_manager_records_a_finished_chat_model_and_unbinds_an_old_drafter(tmp_path: Path) -> None:
    small = model_catalog.entry("small")
    assert small is not None
    models = tmp_path / "models"
    gguf(models / "mtp-old.gguf")
    (tmp_path / "server.env").write_text("MODEL_FILE=old.gguf\nMTP_FILE=mtp-old.gguf\nCONTEXT=8192\n")
    fake = Fake()
    manager = DownloadManager(models, fake, free_bytes=lambda: 10**13)
    manager.start("small")
    assert fake.reported.wait(2)
    fake.release.set()
    manager.wait(2)
    assert small.drafter is not None and small.vision is not None
    assert sorted(env_lines(tmp_path)) == sorted([f"MODEL_FILE={small.file}", f"MTP_FILE={small.drafter.name}", f"MMPROJ_FILE={small.vision.name}", "CONTEXT=8192"])  # its own drafter and vision file came with it, and the old drafter is gone
    assert [e["id"] for e in Manifest(tmp_path).entries()] == ["small"]


def test_use_a_file_i_already_have_is_recorded_as_own_and_has_no_drafter(tmp_path: Path) -> None:
    models = owner_layout(tmp_path)
    (tmp_path / "server.env").write_text(f"MODEL_FILE={SHARDS[0]}\n")
    mine = gguf(tmp_path / "elsewhere" / "My Model.gguf")
    manager = DownloadManager(models, Fake(), free_bytes=lambda: 10**13)
    name = manager.use_existing_file(mine)
    items = {e["id"]: e for e in Manifest(tmp_path).entries()}
    assert items[name[: -len(".gguf")]]["source"] == "own" and items[name[: -len(".gguf")]]["verified"] is False
    assert model_env.read_bound(tmp_path / "server.env") == {"MODEL_FILE": name}  # the Qwen4 drafter beside it is NOT paired with the new file
    assert items["xl"]["drafter"]["name"] == DRAFTER  # and the old model kept its own, recorded before MODEL_FILE changed


# ---- what run.sh says is running -----------------------------------------------------------------------------------------------------------

def write_active(data: Path, **fields: object) -> None:
    (data / "active-model.json").write_text(json.dumps({"model": None, "modelSource": "search", "drafter": None, "drafterSource": None, "vision": None, "visionSource": None, **fields}))


def test_a_model_found_outside_models_is_linked_in_and_recorded_with_its_drafter(tmp_path: Path, logs: Path) -> None:
    data, lm = tmp_path / "data", tmp_path / "lmstudio"
    for name in (*SHARDS, DRAFTER):
        gguf(lm / name)
    write_active(data.mkdir() or data, model=str(lm / SHARDS[0]), drafter=str(lm / DRAFTER), drafterSource="search")
    models_migrate.record_active(data)
    (entry,) = Manifest(data).entries()
    assert entry["source"] == "found" and entry["files"] == SHARDS and entry["drafter"]["name"] == DRAFTER
    for name in (*SHARDS, DRAFTER):
        assert (data / "models" / name).is_symlink() and (data / "models" / name).resolve() == (lm / name).resolve()  # linked, never copied
        assert (lm / name).read_bytes() == b"GGUF"
    assert not (data / "server.env").exists()  # recording what runs changes nothing about how it starts
    assert "/" not in (logs / "models.log").read_text().replace("T", "")  # numbers and ids only


def test_a_model_already_in_models_is_recorded_without_links(tmp_path: Path) -> None:
    models = owner_layout(tmp_path)
    write_active(tmp_path, model=str(models / SHARDS[0]), drafter=str(models / DRAFTER))
    models_migrate.record_active(tmp_path)
    assert not [p for p in models.iterdir() if p.is_symlink()]
    assert [e["files"] for e in Manifest(tmp_path).entries()] == [SHARDS]
    models_migrate.record_active(tmp_path)  # a second look adds nothing
    assert len(Manifest(tmp_path).entries()) == 1


@pytest.mark.parametrize("body", ["not json", "[]", '{"model": 7}', '{"model": "relative.gguf"}', '{"model": "/no/such/file.gguf"}'])
def test_a_bad_active_file_records_nothing(tmp_path: Path, body: str) -> None:
    (tmp_path / "active-model.json").write_text(body)
    models_migrate.record_active(tmp_path)
    assert not (tmp_path / "models.json").exists()


def test_a_running_file_that_is_not_a_model_is_not_recorded(tmp_path: Path) -> None:
    write_active(tmp_path, model=str(gguf(tmp_path / "x.gguf", b"nope")))
    models_migrate.record_active(tmp_path)
    assert not (tmp_path / "models.json").exists()


# ---- GET /api/models -----------------------------------------------------------------------------------------------------------------------------

def test_the_route_answers_with_names_only_and_brings_an_old_install_over(tmp_path: Path) -> None:
    models = owner_layout(tmp_path)
    (tmp_path / "server.env").write_text(f"MODEL_FILE={SHARDS[0]}\nSUMMARY_FILE=s.gguf\n")
    gguf(tmp_path / "models-summary" / "s.gguf")
    write_active(tmp_path, model=str(models / SHARDS[0]), drafter=str(models / DRAFTER), vision=None)
    models_routes.refresh(tmp_path)  # what the store does once at start; a GET itself never writes
    status, body = models_routes.get(tmp_path, ["api", "models"])
    assert status == 200 and body["switch"] is None
    assert body["active"] == {"id": "xl", "model": SHARDS[0], "drafter": DRAFTER, "vision": None, "chosen": True}
    assert [e["id"] for e in body["installed"]] == ["xl"] and body["summary"] == {"file": "s.gguf", "present": True}
    assert str(tmp_path) not in json.dumps(body)  # no path leaves the store
    assert models_routes.get(tmp_path, ["api", "models", "x"])[0] == 404


def test_the_route_with_nothing_installed_is_empty_not_an_error(tmp_path: Path) -> None:
    assert models_routes.get(tmp_path, ["api", "models"]) == (200, {"active": None, "installed": [], "summary": None, "switch": None, "replying": False})


def test_the_route_is_served_by_the_real_server(tmp_path: Path) -> None:
    owner_layout(tmp_path)
    (tmp_path / "server.env").write_text(f"MODEL_FILE={SHARDS[0]}\n")
    models_routes.refresh(tmp_path)
    server = make_server(Store(":memory:"), tree_background=False, allowed_origins={"http://app.local"}, data_root=tmp_path, downloads=DownloadManager(tmp_path / "models", Fake()))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/api/models") as r:
            body = json.load(r)
    finally:
        server.shutdown()
    assert body["installed"][0]["drafter"]["name"] == DRAFTER


def test_positive_control_a_path_in_a_models_log_line_would_be_seen(tmp_path: Path, logs: Path) -> None:
    sourcelog.write("models", "planted", where="/somewhere/x.gguf")
    assert "/" in (logs / "models.log").read_text().split("planted", 1)[1]


def test_first_run_state_is_untouched_by_the_manifest(tmp_path: Path) -> None:
    run = FirstRun(tmp_path)
    assert run.load()["state"] == "choosing" and not (tmp_path / "models.json").exists()


# ---- review fixes ---------------------------------------------------------------------------------------------------------------------------

def test_a_get_never_writes(tmp_path: Path) -> None:
    models = owner_layout(tmp_path)
    (tmp_path / "server.env").write_text(f"MODEL_FILE={SHARDS[0]}\n")
    write_active(tmp_path, model=str(models / SHARDS[0]))
    before = sorted(p.name for p in tmp_path.rglob("*"))
    for _ in range(2):
        status, body = models_routes.get(tmp_path, ["api", "models"])
        assert status == 200 and body["installed"] == []
    assert sorted(p.name for p in tmp_path.rglob("*")) == before and (tmp_path / "server.env").read_text() == f"MODEL_FILE={SHARDS[0]}\n"


def test_the_store_start_does_the_writing(tmp_path: Path) -> None:
    models = owner_layout(tmp_path)
    (tmp_path / "server.env").write_text(f"MODEL_FILE={SHARDS[0]}\n")
    write_active(tmp_path, model=str(models / SHARDS[0]), drafter=str(models / DRAFTER))
    models_routes.refresh(tmp_path)
    assert models_routes.get(tmp_path, ["api", "models"])[1]["installed"][0]["drafter"]["name"] == DRAFTER


def test_decide_is_legacy_when_the_model_comes_only_from_the_environment_or_differs(tmp_path: Path) -> None:
    owner_layout(tmp_path)
    assert models_migrate.decide(tmp_path, None, SHARDS[0]) == "legacy"  # no MODEL_FILE in server.env
    (tmp_path / "server.env").write_text(f"MODEL_FILE={SHARDS[0]}\n")
    assert models_migrate.decide(tmp_path, None, "other.gguf") == "legacy"
    assert not (tmp_path / "models.json").exists()
    assert models_migrate.decide(tmp_path, None, SHARDS[0]) == "bound"


def test_a_first_drafter_with_an_unusable_name_decides_nothing_and_logs_a_count(tmp_path: Path, logs: Path) -> None:
    gguf(tmp_path / "models" / "m.gguf")
    gguf(tmp_path / "models" / "mtp one (1).gguf")
    (tmp_path / "server.env").write_text("MODEL_FILE=m.gguf\n")
    assert models_migrate.decide(tmp_path) == "legacy" and not (tmp_path / "models.json").exists() and env_lines(tmp_path) == ["MODEL_FILE=m.gguf"]
    assert "migrate.unusable_name drafter=1 vision=0" in (logs / "models.log").read_text()


def test_a_manifest_from_a_newer_version_is_never_overwritten(tmp_path: Path, logs: Path) -> None:
    newer = '{"version": 2, "entries": []}'
    (tmp_path / "models.json").write_text(newer)
    manifest = Manifest(tmp_path)
    assert manifest.status() == "newer" and manifest.entries() == []
    manifest.upsert({"id": "a", "label": "a", "source": "own", "files": ["a.gguf"], "bytes": 1, "verified": False})
    manifest.repair()
    assert (tmp_path / "models.json").read_text() == newer and not (tmp_path / "models.json.bak").exists()
    assert "manifest.newer_version" in (logs / "models.log").read_text()


def test_a_damaged_manifest_is_kept_as_a_backup_before_it_is_rebuilt(tmp_path: Path) -> None:
    gguf(tmp_path / "models" / "m.gguf")
    (tmp_path / "models.json").write_text("{ broken")
    Manifest(tmp_path).repair()
    assert (tmp_path / "models.json.bak").read_text() == "{ broken" and Manifest(tmp_path).status() == "ok"


def test_reading_a_damaged_manifest_does_not_write(tmp_path: Path) -> None:
    gguf(tmp_path / "models" / "m.gguf")
    (tmp_path / "models.json").write_text("{ broken")
    assert [e["id"] for e in Manifest(tmp_path).entries()] == ["m"]
    assert (tmp_path / "models.json").read_text() == "{ broken"


def test_two_writers_at_once_lose_no_entry(tmp_path: Path) -> None:
    def add(n: int) -> None:
        Manifest(tmp_path).upsert({"id": f"m{n}", "label": "m", "source": "own", "files": [f"m{n}.gguf"], "bytes": 1, "verified": False})

    threads = [threading.Thread(target=add, args=(n,)) for n in range(12)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(e["id"] for e in Manifest(tmp_path).entries()) == sorted(f"m{n}" for n in range(12))


def test_bind_keeps_every_other_line_byte_for_byte_including_crlf_and_blank_lines(tmp_path: Path) -> None:
    env = tmp_path / "server.env"
    env.write_bytes(b"CONTEXT=65536\r\n\r\nMODEL_FILE=old.gguf\nMTP_FILE=mtp-old.gguf\nMODEL_FILE=older.gguf\nCACHE_TYPE=q4_0\r\nlast=1")
    model_env.bind(env, "new.gguf", None, "mmproj-new.gguf")
    assert env.read_bytes() == b"CONTEXT=65536\r\n\r\nMODEL_FILE=new.gguf\nCACHE_TYPE=q4_0\r\nlast=1\nMMPROJ_FILE=mmproj-new.gguf\n"


def test_an_existing_link_is_never_retargeted(tmp_path: Path) -> None:
    data = tmp_path / "data"
    a, b = gguf(tmp_path / "a" / "x.gguf"), gguf(tmp_path / "b" / "x.gguf")
    (data / "models").mkdir(parents=True)
    (data / "models" / "x.gguf").symlink_to(a)
    write_active(data, model=str(b))
    models_migrate.record_active(data)
    assert (data / "models" / "x.gguf").resolve() == a.resolve() and not (data / "models.json").exists()
