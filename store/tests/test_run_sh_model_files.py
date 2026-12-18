"""run.sh finds the two files the store wrote (MODEL_FILE, SUMMARY_FILE in server.env), only inside models/ and models-summary/ (C-90 step 2)."""

from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
STUB = '#!/bin/sh\nprintf "%s\\n" "$@" > "$REPORT"\n'


PYWRAP = """#!/bin/sh
# stands in for the bundled python: the store start is recorded, every other call (datadir.py, the profile builder) runs the real one
case "$*" in
  *chatstore.server*) printf "%s\\n" "$@" > "$STORE_REPORT"; exit 0 ;;
esac
exec "$REAL_PY" "$@"
"""


def run(tmp: Path, env_lines: str, *, extra: dict[str, str] | None = None, script: Path | None = None) -> tuple[str, str, str]:
    """Returns (llama-server arguments, run.sh stderr, the store's arguments): run.sh is run twice, ONLY=model then ONLY=store, with stubs for both programs."""
    here, data = tmp / "here", tmp / "data"
    (here / "store").mkdir(parents=True, exist_ok=True)
    (here / "scripts").mkdir(exist_ok=True)
    (here / "ui" / "apps" / "chat" / "dist").mkdir(parents=True, exist_ok=True)
    if not (here / "store" / "src").exists():
        (here / "store" / "src").symlink_to(REPO / "store" / "src")
    shutil.copy(script or REPO / "run.sh", here / "run.sh")
    (here / "scripts" / "memory.sh").write_text("#!/bin/sh\nexit 0\n")
    stub = tmp / "bin" / "llama-server"
    stub.parent.mkdir(exist_ok=True)
    stub.write_text(STUB)
    stub.chmod(0o755)
    pywrap = tmp / "bin" / "python3"
    pywrap.write_text(PYWRAP)
    pywrap.chmod(0o755)
    data.mkdir(exist_ok=True)
    (data / "server.env").write_text(env_lines)
    (tmp / "home").mkdir(exist_ok=True)
    report, store_report = tmp / "report.txt", tmp / "store-report.txt"
    base = {**os.environ, "HOME": str(tmp / "home"), "MARGIN_DATA_DIR": str(data), "LLAMA_SERVER": str(stub), "REPORT": str(report), "STORE_REPORT": str(store_report),
            "MARGIN_RUNTIME": "", "MARGIN_PYTHON": str(pywrap), "REAL_PY": sys.executable, "TOOLS": "none", "STORE_PORT": str(spare_port())}
    for var in ("MODEL", "MODELS", "SUMMARY_MODEL", "SUMMARY_FILE", "MODEL_FILE", "MTP_FILE", "MMPROJ_FILE", "MTP", "MMPROJ", "SUMMARIZER", "SERVER_ENV", "EMBEDDING_MODEL", "EMBEDDING_FILE", "EMBEDDING_IDLE"):
        base.pop(var, None)
    env = {**base, **(extra or {})}
    report.unlink(missing_ok=True)
    store_report.unlink(missing_ok=True)
    model = subprocess.run(["/bin/bash", str(here / "run.sh")], capture_output=True, text=True, env={**env, "ONLY": "model", "PORT": str(spare_port())}, timeout=60, check=False, cwd=here)
    subprocess.run(["/bin/bash", str(here / "run.sh")], capture_output=True, text=True, env={**env, "ONLY": "store"}, timeout=60, check=False, cwd=here)
    return (report.read_text() if report.exists() else ""), model.stderr, (store_report.read_text() if store_report.exists() else "")


def spare_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def model_arg(args: str) -> str:
    lines = args.splitlines()
    return lines[lines.index("-m") + 1] if "-m" in lines else ""


def gguf(path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"GGUF")
    return path


def test_model_file_picks_the_file_in_models_even_when_another_gguf_sorts_first(tmp_path: Path) -> None:
    data = tmp_path / "data"
    gguf(data / "models" / "a-first.gguf")
    gguf(data / "models" / "mine.gguf")
    args, err, _ = run(tmp_path, "MODEL_FILE=mine.gguf\n")
    assert model_arg(args) == str(data / "models" / "mine.gguf"), err


def test_without_model_file_the_old_search_still_runs(tmp_path: Path) -> None:
    data = tmp_path / "data"
    gguf(data / "models" / "a-first.gguf")
    gguf(data / "models" / "b.gguf")
    args, err, _ = run(tmp_path, "CONTEXT=8192\n")
    assert model_arg(args) == str(data / "models" / "a-first.gguf"), err


def test_an_explicit_model_in_the_environment_beats_model_file(tmp_path: Path) -> None:
    data = tmp_path / "data"
    gguf(data / "models" / "mine.gguf")
    other = gguf(tmp_path / "x" / "explicit.gguf")
    args, _, _ = run(tmp_path, "MODEL_FILE=mine.gguf\n", extra={"MODEL": str(other)})
    assert model_arg(args) == str(other)


@pytest.mark.parametrize("value", ["../x.gguf", "a/b.gguf", "..", "x..gguf", "/etc/hosts", ".hidden.gguf", "-rf.gguf", "notgguf.txt", "a b.gguf", "mine.gguf;id", "$(id).gguf"])
def test_a_model_file_with_a_slash_dots_or_odd_characters_is_ignored(tmp_path: Path, value: str) -> None:
    data = tmp_path / "data"
    gguf(data / "models" / "a-first.gguf")
    gguf(tmp_path / "x.gguf")  # what '../x.gguf' from models/ would name... one level up from data/models is data/, so also plant there
    gguf(data / "x.gguf")
    args, err, _ = run(tmp_path, f"MODEL_FILE={value}\n")
    assert model_arg(args) == str(data / "models" / "a-first.gguf"), (value, err)  # fell back to the normal search


def test_a_model_file_that_does_not_exist_falls_back(tmp_path: Path) -> None:
    data = tmp_path / "data"
    gguf(data / "models" / "a-first.gguf")
    args, _, _ = run(tmp_path, "MODEL_FILE=gone.gguf\n")
    assert model_arg(args) == str(data / "models" / "a-first.gguf")


def test_a_link_in_models_to_a_real_gguf_is_allowed(tmp_path: Path) -> None:
    data = tmp_path / "data"
    real = gguf(tmp_path / "elsewhere" / "theirs.gguf")
    (data / "models").mkdir(parents=True)
    (data / "models" / "theirs.gguf").symlink_to(real)
    args, err, _ = run(tmp_path, "MODEL_FILE=theirs.gguf\n")
    assert model_arg(args) == str(data / "models" / "theirs.gguf"), err


def test_a_link_in_models_to_something_that_is_not_a_gguf_file_is_ignored(tmp_path: Path) -> None:
    data = tmp_path / "data"
    (tmp_path / "secret.txt").write_text("secret")
    (tmp_path / "somedir").mkdir()
    gguf(data / "models" / "a-first.gguf")
    (data / "models" / "evil.gguf").symlink_to(tmp_path / "secret.txt")
    (data / "models" / "dirlink.gguf").symlink_to(tmp_path / "somedir")
    (data / "models" / "dangling.gguf").symlink_to(tmp_path / "nowhere.gguf")
    for name in ("evil.gguf", "dirlink.gguf", "dangling.gguf"):
        args, _, _ = run(tmp_path, f"MODEL_FILE={name}\n")
        assert model_arg(args) == str(data / "models" / "a-first.gguf"), name


def test_a_gguf_named_folder_or_a_link_to_one_is_never_taken_as_the_model(tmp_path: Path) -> None:
    data = tmp_path / "data"
    gguf(data / "models" / "a-first.gguf")
    (data / "models" / "folder.gguf").mkdir()
    (tmp_path / "elsewhere.gguf").mkdir()
    (data / "models" / "dirlink.gguf").symlink_to(tmp_path / "elsewhere.gguf")
    for name in ("folder.gguf", "dirlink.gguf"):
        args, _, _ = run(tmp_path, f"MODEL_FILE={name}\n")
        assert model_arg(args) == str(data / "models" / "a-first.gguf"), name


def test_a_link_chain_that_ends_outside_a_gguf_is_ignored(tmp_path: Path) -> None:
    data = tmp_path / "data"
    (tmp_path / "t.txt").write_text("x")
    (tmp_path / "hop.gguf").symlink_to(tmp_path / "t.txt")
    (data / "models").mkdir(parents=True)
    gguf(data / "models" / "a-first.gguf")
    (data / "models" / "chain.gguf").symlink_to(tmp_path / "hop.gguf")
    args, _, _ = run(tmp_path, "MODEL_FILE=chain.gguf\n")
    assert model_arg(args) == str(data / "models" / "a-first.gguf")


def test_summary_file_feeds_the_stores_summary_model_from_models_summary(tmp_path: Path) -> None:
    data = tmp_path / "data"
    summary = gguf(data / "models-summary" / "helper.gguf")
    _, _, store = run(tmp_path, "SUMMARY_FILE=helper.gguf\n")
    lines = store.splitlines()
    assert "--summary-model" in lines and lines[lines.index("--summary-model") + 1] == str(summary)


def test_a_summary_file_can_never_be_a_chat_model_and_a_symlink_there_is_ignored(tmp_path: Path) -> None:
    data = tmp_path / "data"
    real = gguf(tmp_path / "elsewhere" / "h.gguf")
    (data / "models-summary").mkdir(parents=True)
    (data / "models-summary" / "helper.gguf").symlink_to(real)
    _, _, store = run(tmp_path, "SUMMARY_FILE=helper.gguf\n")
    assert str(data / "models-summary") not in store  # the summary folder takes real files only
    gguf(data / "models-summary" / "only-summary.gguf")
    args, err, _ = run(tmp_path, "CONTEXT=8192\n")
    assert "only-summary.gguf" not in args  # the chat search never looks in models-summary
    assert "no model found" in err or model_arg(args) == ""


@pytest.mark.parametrize("value", ["../x.gguf", "a/b.gguf", "..", "/etc/hosts", "x.txt"])
def test_a_bad_summary_file_is_ignored(tmp_path: Path, value: str) -> None:
    data = tmp_path / "data"
    gguf(data / "x.gguf")
    gguf(data / "models-summary" / "x.gguf")
    _, _, store = run(tmp_path, f"SUMMARY_FILE={value}\n")
    assert "models-summary" not in store, value


def test_an_explicit_summary_model_beats_summary_file(tmp_path: Path) -> None:
    data = tmp_path / "data"
    gguf(data / "models-summary" / "helper.gguf")
    other = gguf(tmp_path / "x" / "mine.gguf")
    _, _, store = run(tmp_path, "SUMMARY_FILE=helper.gguf\n", extra={"SUMMARY_MODEL": str(other)})
    assert str(other) in store.splitlines()


@pytest.mark.parametrize("kind", ["link-to-text", "folder", "dangling"])
def test_a_refused_model_file_is_not_picked_up_again_by_the_old_search(tmp_path: Path, kind: str) -> None:
    """The name check refuses models/a.gguf; the older `find` must not hand the same entry to llama-server (no decoy sorts first)."""
    data = tmp_path / "data"
    (data / "models").mkdir(parents=True)
    entry = data / "models" / "a.gguf"
    if kind == "link-to-text":
        (tmp_path / "passwd.txt").write_text("root:x:0:0")
        entry.symlink_to(tmp_path / "passwd.txt")
    elif kind == "folder":
        entry.mkdir()
    else:
        entry.symlink_to(tmp_path / "nowhere.gguf")
    args, _, _ = run(tmp_path, "MODEL_FILE=a.gguf\n")
    assert "a.gguf" not in model_arg(args), (kind, args)


def test_the_old_search_skips_a_file_that_does_not_start_with_the_gguf_magic(tmp_path: Path) -> None:
    data = tmp_path / "data"
    (data / "models").mkdir(parents=True)
    (data / "models" / "a-text.gguf").write_text("not a model")
    (data / "models" / "folder.gguf").mkdir()
    real = gguf(data / "models" / "b-real.gguf")
    args, err, _ = run(tmp_path, "CONTEXT=8192\n")
    assert model_arg(args) == str(real), err


def test_a_model_file_name_with_a_slash_is_refused_even_when_that_file_exists(tmp_path: Path) -> None:
    data = tmp_path / "data"
    inner = gguf(data / "models" / "a" / "b.gguf")
    args, err, _ = run(tmp_path, "MODEL_FILE=a/b.gguf\n")
    assert model_arg(args) != str(inner), err


@pytest.mark.parametrize("kind", ["junk", "empty", "link-to-junk"])
def test_a_model_file_that_is_not_a_real_gguf_is_refused_like_the_search_does(tmp_path: Path, kind: str) -> None:
    data = tmp_path / "data"
    gguf(data / "models" / "a-first.gguf")
    if kind == "junk":
        (data / "models" / "bad.gguf").write_bytes(b"not a model")
    elif kind == "empty":
        (data / "models" / "bad.gguf").write_bytes(b"")
    else:
        (tmp_path / "elsewhere").mkdir()
        (tmp_path / "elsewhere" / "junk.gguf").write_bytes(b"junk")
        (data / "models" / "bad.gguf").symlink_to(tmp_path / "elsewhere" / "junk.gguf")
    args, err, _ = run(tmp_path, "MODEL_FILE=bad.gguf\n")
    assert model_arg(args) == str(data / "models" / "a-first.gguf"), (kind, err)


def embedding_arg(store_args: str) -> str:
    lines = store_args.splitlines()
    return lines[lines.index("--embedding-model") + 1] if "--embedding-model" in lines else ""


def test_embedding_file_feeds_the_stores_embedding_model_from_models_embedding(tmp_path: Path) -> None:
    """C-445: the meaning-search model is passed like the summary model: a plain name inside models-embedding, and only when the file is there."""
    data = tmp_path / "data"
    gguf(data / "models-embedding" / "bge-small.gguf")
    _, err, store = run(tmp_path, "", extra={"EMBEDDING_FILE": "bge-small.gguf"})
    assert embedding_arg(store) == str(data / "models-embedding" / "bge-small.gguf"), err
    assert store.splitlines()[store.splitlines().index("--embedding-idle") + 1] == "600"
    assert store.splitlines().count("--llama-server") == 1  # once, whether or not the summary model is there


def test_embedding_file_in_server_env_is_read_like_summary_file(tmp_path: Path) -> None:
    """C-445 S5: the download writes EMBEDDING_FILE to server.env, so run.sh must read it from there (not only from the process environment)."""
    data = tmp_path / "data"
    gguf(data / "models-embedding" / "bge-small.gguf")
    _, err, store = run(tmp_path, "EMBEDDING_FILE=bge-small.gguf\n")
    assert embedding_arg(store) == str(data / "models-embedding" / "bge-small.gguf"), err


def test_without_an_embedding_file_the_store_gets_no_embedding_argument(tmp_path: Path) -> None:
    gguf(tmp_path / "data" / "models-embedding" / "bge-small.gguf")
    _, _, store = run(tmp_path, "")
    assert "--embedding-model" not in store.splitlines()
    _, _, store = run(tmp_path, "", extra={"EMBEDDING_FILE": "gone.gguf"})
    assert "--embedding-model" not in store.splitlines()


@pytest.mark.parametrize("value", ["../x.gguf", "a/b.gguf", "x..gguf", ".hidden.gguf", "notgguf.txt", "mine.gguf;id"])
def test_a_bad_embedding_file_name_is_ignored(tmp_path: Path, value: str) -> None:
    gguf(tmp_path / "data" / "x.gguf")
    _, _, store = run(tmp_path, "", extra={"EMBEDDING_FILE": value})
    assert "--embedding-model" not in store.splitlines()


def test_a_link_in_models_embedding_is_ignored_and_an_explicit_model_wins(tmp_path: Path) -> None:
    data = tmp_path / "data"
    real = gguf(tmp_path / "elsewhere" / "theirs.gguf")
    (data / "models-embedding").mkdir(parents=True)
    (data / "models-embedding" / "theirs.gguf").symlink_to(real)
    _, _, store = run(tmp_path, "", extra={"EMBEDDING_FILE": "theirs.gguf"})
    assert "--embedding-model" not in store.splitlines()
    _, _, store = run(tmp_path, "", extra={"EMBEDDING_MODEL": str(real), "EMBEDDING_IDLE": "30"})
    assert embedding_arg(store) == str(real) and store.splitlines()[store.splitlines().index("--embedding-idle") + 1] == "30"
