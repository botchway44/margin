"""firstrun.json, the two server.env keys and 'a model file I already have' (firstrun_state.py, C-90 step 2)."""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from chatstore import firstrun_state
from chatstore.firstrun_state import FirstRun, RefusedFile


def make(tmp_path: Path) -> FirstRun:
    return FirstRun(tmp_path, server_env=tmp_path / "server.env")


def test_a_new_folder_starts_at_choosing(tmp_path: Path) -> None:
    state = make(tmp_path).load()
    assert state["state"] == "choosing" and state["chat"] is None and state["summary"] is None


def test_save_then_load_round_trips_and_the_file_is_private(tmp_path: Path) -> None:
    run = make(tmp_path)
    run.save({"state": "downloading", "chat": {"id": "small", "file": "a.gguf", "source": "download", "state": "queued", "verified": []}, "summary": None})
    assert run.load()["chat"] == {"id": "small", "file": "a.gguf", "source": "download", "state": "queued", "verified": []}
    assert (os.stat(tmp_path / "firstrun.json").st_mode & 0o777) == 0o600
    assert not [p for p in tmp_path.iterdir() if p.name.startswith("firstrun.json.")]  # no temp file left behind


def test_a_crash_while_writing_leaves_the_old_file_valid(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    run = make(tmp_path)
    good = {"state": "downloading", "chat": {"id": "small", "file": "a.gguf", "source": "download", "state": "downloading", "verified": []}, "summary": None}
    run.save(good)
    before = (tmp_path / "firstrun.json").read_bytes()

    def boom(src: str | os.PathLike[str], dst: str | os.PathLike[str]) -> None:
        raise OSError("power cut between the write and the rename")

    monkeypatch.setattr(firstrun_state.os, "replace", boom)
    with pytest.raises(OSError):
        run.save({**good, "state": "done"})
    monkeypatch.undo()
    assert (tmp_path / "firstrun.json").read_bytes() == before  # never partially written
    assert run.load()["state"] == "downloading"
    assert not [p for p in tmp_path.iterdir() if p.name.startswith("firstrun.json.")]


def test_a_torn_or_foreign_file_reads_as_choosing_not_a_crash(tmp_path: Path) -> None:
    run = make(tmp_path)
    for text in ('{"state": "downl', "[]", '{"state": "weird"}', '{"state": "done", "chat": {"file": "../../etc/passwd"}}'):
        (tmp_path / "firstrun.json").write_text(text)
        assert run.load()["state"] == "choosing", text
    (tmp_path / "firstrun.json").write_text('{"state": "done", "chat": {"id": "small", "file": "../x.gguf", "source": "download", "state": "done", "verified": []}, "summary": null}')
    assert run.load()["chat"] is None  # a file name with a slash is never trusted, even from our own file


@pytest.mark.parametrize("name", ["gemma-4-12B-it-Q4_0.gguf", "a.gguf", "Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf"])
def test_good_names(name: str) -> None:
    assert firstrun_state.safe_name(name)


@pytest.mark.parametrize("name", ["", "../a.gguf", "a/b.gguf", "..", "a..b.gguf", "/etc/passwd.gguf", "a.txt", "a b.gguf", ".hidden.gguf", "-rf.gguf", "a.gguf\n", "a=b.gguf", "x" * 300 + ".gguf"])
def test_bad_names(name: str) -> None:
    assert not firstrun_state.safe_name(name)


def test_server_env_gets_the_key_and_keeps_every_other_line(tmp_path: Path) -> None:
    env = tmp_path / "server.env"
    env.write_text("CONTEXT=32768\nCACHE_TYPE=q8_0\n")
    make(tmp_path).set_server_env("MODEL_FILE", "gemma-4-12B-it-Q4_0.gguf")
    assert env.read_text() == "CONTEXT=32768\nCACHE_TYPE=q8_0\nMODEL_FILE=gemma-4-12B-it-Q4_0.gguf\n"
    assert (os.stat(env).st_mode & 0o777) == 0o600


def test_server_env_replaces_an_older_line_of_the_same_key_because_the_first_one_wins_in_run_sh(tmp_path: Path) -> None:
    env = tmp_path / "server.env"
    env.write_text("MODEL_FILE=old.gguf\nCONTEXT=8192\nMODEL_FILE=older.gguf")
    run = make(tmp_path)
    run.set_server_env("MODEL_FILE", "new.gguf")
    run.set_server_env("SUMMARY_FILE", "sum.gguf")
    assert env.read_text() == "CONTEXT=8192\nMODEL_FILE=new.gguf\nSUMMARY_FILE=sum.gguf\n"


@pytest.mark.parametrize("key,value", [("MODEL_FILE", "../x.gguf"), ("MODEL_FILE", "a/b.gguf"), ("SUMMARY_FILE", "x.txt"), ("CONTEXT", "1"), ("PATH", "a.gguf"), ("MODEL_FILE", "a.gguf\nPATH=/x")])
def test_server_env_refuses_other_keys_and_unsafe_values(tmp_path: Path, key: str, value: str) -> None:
    with pytest.raises(ValueError):
        make(tmp_path).set_server_env(key, value)
    assert not (tmp_path / "server.env").exists()


def gguf(path: Path, size: int = 64) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"GGUF" + b"\0" * size)
    return path


def test_a_file_i_already_have_becomes_a_link_inside_models_and_model_file_points_at_it(tmp_path: Path) -> None:
    mine = gguf(tmp_path / "elsewhere" / "My Model v2.gguf")
    run = make(tmp_path)
    name = run.use_existing_file(mine)
    link = tmp_path / "models" / name
    assert link.is_symlink() and Path(os.path.realpath(link)) == mine.resolve()
    assert firstrun_state.safe_name(name) and name.endswith(".gguf")
    assert "MODEL_FILE=" + name in (tmp_path / "server.env").read_text()
    state = run.load()
    assert state["state"] == "done" and state["chat"] == {"id": "", "file": name, "source": "file", "state": "done", "verified": []}
    assert mine.read_bytes().startswith(b"GGUF")  # the file itself is untouched, never copied or moved


@pytest.mark.parametrize("make_source", ["text", "dir", "missing", "link-to-text", "empty-name"])
def test_a_file_that_is_not_a_gguf_regular_file_is_refused(tmp_path: Path, make_source: str) -> None:
    src = tmp_path / "x"
    if make_source == "text":
        src = tmp_path / "notes.txt"
        src.write_text("hi")
    elif make_source == "dir":
        src = tmp_path / "folder.gguf"
        src.mkdir()
    elif make_source == "link-to-text":
        target = tmp_path / "notes.txt"
        target.write_text("hi")
        src = tmp_path / "looks-fine.gguf"
        src.symlink_to(target)
    elif make_source == "empty-name":
        src = tmp_path / ".gguf"
        src.write_bytes(b"GGUF")
    with pytest.raises(RefusedFile):
        make(tmp_path).use_existing_file(src)
    assert not (tmp_path / "models").exists() or not list((tmp_path / "models").iterdir())
    assert not (tmp_path / "server.env").exists()


def test_a_symlink_that_points_at_a_gguf_is_followed_once_and_the_new_link_points_at_the_real_file(tmp_path: Path) -> None:
    real = gguf(tmp_path / "real" / "m.gguf")
    hop = tmp_path / "hop.gguf"
    hop.symlink_to(real)
    name = make(tmp_path).use_existing_file(hop)
    assert Path(os.path.realpath(tmp_path / "models" / name)) == real.resolve()


def test_a_shard_other_than_the_first_is_refused_and_the_first_links_its_siblings(tmp_path: Path) -> None:
    folder = tmp_path / "shards"
    shards = [gguf(folder / f"Big-0000{n}-of-00003.gguf") for n in (1, 2, 3)]
    with pytest.raises(RefusedFile, match="first"):
        make(tmp_path).use_existing_file(shards[1])
    name = make(tmp_path).use_existing_file(shards[0])
    assert name == "Big-00001-of-00003.gguf"
    assert sorted(p.name for p in (tmp_path / "models").iterdir()) == [s.name for s in shards]
    assert all((tmp_path / "models" / s.name).is_symlink() for s in shards)


def test_a_missing_shard_is_refused_rather_than_half_linked(tmp_path: Path) -> None:
    folder = tmp_path / "shards"
    gguf(folder / "Big-00001-of-00003.gguf")
    gguf(folder / "Big-00002-of-00003.gguf")
    with pytest.raises(RefusedFile, match="missing"):
        make(tmp_path).use_existing_file(folder / "Big-00001-of-00003.gguf")
    assert not (tmp_path / "models").exists() or not list((tmp_path / "models").iterdir())


def test_a_name_already_taken_by_a_real_file_is_never_overwritten(tmp_path: Path) -> None:
    (tmp_path / "models").mkdir()
    (tmp_path / "models" / "m.gguf").write_bytes(b"GGUFdownloaded")
    mine = gguf(tmp_path / "other" / "m.gguf")
    name = make(tmp_path).use_existing_file(mine)
    assert name != "m.gguf" and (tmp_path / "models" / "m.gguf").read_bytes() == b"GGUFdownloaded"
    assert json.loads((tmp_path / "firstrun.json").read_text())["chat"]["file"] == name


def test_a_text_file_named_gguf_is_refused_and_nothing_is_linked(tmp_path: Path) -> None:
    src = tmp_path / "elsewhere" / "secret.gguf"
    src.parent.mkdir()
    src.write_text("hunter2 is not a model")
    with pytest.raises(RefusedFile):
        make(tmp_path).use_existing_file(src)
    assert not (tmp_path / "models").exists() or not list((tmp_path / "models").iterdir())
    assert not (tmp_path / "server.env").exists() and not (tmp_path / "firstrun.json").exists()


@pytest.mark.parametrize("name", ["x..gguf", "-rf.gguf"])
def test_a_name_the_env_would_refuse_leaves_no_stray_link(tmp_path: Path, name: str, monkeypatch: pytest.MonkeyPatch) -> None:
    mine = gguf(tmp_path / "elsewhere" / name)
    monkeypatch.setattr(FirstRun, "_link_name", staticmethod(lambda models, target: name))  # a name the sanitiser let through
    with pytest.raises(RefusedFile):
        make(tmp_path).use_existing_file(mine)
    assert not (tmp_path / "models").exists() or not list((tmp_path / "models").iterdir())
    assert not (tmp_path / "server.env").exists()


def test_a_failed_env_write_removes_the_link_it_made(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    mine = gguf(tmp_path / "elsewhere" / "ok.gguf")
    run = make(tmp_path)

    def boom(self: FirstRun, key: str, value: str) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(FirstRun, "set_server_env", boom)
    with pytest.raises(OSError):
        run.use_existing_file(mine)
    assert not list((tmp_path / "models").iterdir())


def test_two_writers_of_server_env_do_not_lose_each_others_key(tmp_path: Path) -> None:
    import threading

    run = make(tmp_path)
    barrier = threading.Barrier(2)
    real = FirstRun.set_server_env
    errors: list[BaseException] = []

    def write(key: str, value: str) -> None:
        try:
            barrier.wait()
            real(run, key, value)
        except BaseException as error:  # noqa: BLE001
            errors.append(error)

    for _ in range(30):
        (tmp_path / "server.env").unlink(missing_ok=True)
        barrier.reset()
        threads = [threading.Thread(target=write, args=("MODEL_FILE", "a.gguf")), threading.Thread(target=write, args=("SUMMARY_FILE", "b.gguf"))]
        [t.start() for t in threads]
        [t.join() for t in threads]
        text = (tmp_path / "server.env").read_text()
        assert "MODEL_FILE=a.gguf" in text and "SUMMARY_FILE=b.gguf" in text, text
    assert not errors


def test_server_env_keeps_a_line_another_process_added_after_we_started(tmp_path: Path) -> None:
    run = make(tmp_path)
    (tmp_path / "server.env").write_text("CONTEXT=8192\n")
    run.set_server_env("MODEL_FILE", "a.gguf")
    (tmp_path / "server.env").write_text((tmp_path / "server.env").read_text() + "CACHE_TYPE=q4_0\n")  # the desktop app saved a setting
    run.set_server_env("SUMMARY_FILE", "b.gguf")
    text = (tmp_path / "server.env").read_text()
    assert {"CONTEXT=8192", "CACHE_TYPE=q4_0", "MODEL_FILE=a.gguf", "SUMMARY_FILE=b.gguf"} <= set(text.split())


def test_a_failure_after_replacing_an_existing_link_puts_the_old_link_back(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    old = gguf(tmp_path / "elsewhere" / "old.gguf")
    new = gguf(tmp_path / "other" / "m.gguf")
    (tmp_path / "models").mkdir()
    (tmp_path / "models" / "m.gguf").symlink_to(old)  # an earlier "file I already have", under the name the new one will use

    def boom(self: FirstRun, key: str, value: str) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(FirstRun, "set_server_env", boom)
    with pytest.raises(OSError):
        make(tmp_path).use_existing_file(new)
    assert (tmp_path / "models" / "m.gguf").is_symlink() and Path(os.path.realpath(tmp_path / "models" / "m.gguf")) == old.resolve()


def test_a_stale_lock_file_does_not_block_a_save(tmp_path: Path) -> None:
    lock = tmp_path / "server.env.lock"
    lock.write_text("999999\n")  # a writer that died holding it
    os.utime(lock, (1, 1))
    make(tmp_path).set_server_env("MODEL_FILE", "a.gguf")
    assert "MODEL_FILE=a.gguf" in (tmp_path / "server.env").read_text() and not lock.exists()


def test_an_upper_case_shard_name_follows_the_same_rule(tmp_path: Path) -> None:
    folder = tmp_path / "shards"
    shards = [gguf(folder / f"Big-0000{n}-OF-00003.GGUF") for n in (1, 2, 3)]
    with pytest.raises(RefusedFile):
        make(tmp_path).use_existing_file(shards[1])
    name = make(tmp_path).use_existing_file(shards[0])
    assert name == "Big-00001-OF-00003.GGUF"
    assert sorted(p.name for p in (tmp_path / "models").iterdir()) == sorted(s.name for s in shards)
