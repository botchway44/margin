"""run.sh finds the two files the store wrote (MODEL_FILE, SUMMARY_FILE in server.env), only inside models/ and models-summary/ (C-90 step 2)."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
STUB = '#!/bin/sh\nprintf "%s\\n" "$@" > "$REPORT"\n'


def run(tmp: Path, env_lines: str, *, extra: dict[str, str] | None = None, setup: str = "") -> tuple[str, str, str]:
    """Returns (llama-server arguments, run.sh stderr, store arguments). ONLY=model for the model, then ONLY=store for the summary flags."""
    here, data = tmp / "here", tmp / "data"
    (here / "store").mkdir(parents=True, exist_ok=True)
    (here / "scripts").mkdir(exist_ok=True)
    (here / "ui" / "apps" / "chat" / "dist").mkdir(parents=True, exist_ok=True)
    shutil.copy(REPO / "run.sh", here / "run.sh")
    (here / "scripts" / "memory.sh").write_text("#!/bin/sh\nexit 0\n")
    stub = tmp / "bin" / "llama-server"
    stub.parent.mkdir(exist_ok=True)
    stub.write_text(STUB)
    stub.chmod(0o755)
    data.mkdir(exist_ok=True)
    (data / "server.env").write_text(env_lines)
    if setup:
        subprocess.run(["/bin/sh", "-c", setup], check=True, cwd=tmp, env={**os.environ, "DATA": str(data)})
    report = tmp / "report.txt"
    env = {**os.environ, "HOME": str(tmp / "home"), "MARGIN_DATA_DIR": str(data), "ONLY": "model", "PORT": "1", "LLAMA_SERVER": str(stub), "REPORT": str(report), "MARGIN_RUNTIME": "",
           "SUMMARIZER": "1", "TOOLS": "none", "MARGIN_PYTHON": "python3", **(extra or {})}
    (tmp / "home").mkdir(exist_ok=True)
    for var in ("MODEL", "MODELS", "SUMMARY_MODEL", "SUMMARY_FILE", "MODEL_FILE"):
        env.pop(var, None) if not extra or var not in extra else None
    done = subprocess.run(["/bin/bash", str(here / "run.sh")], capture_output=True, text=True, env=env, timeout=60, check=False, cwd=here)
    args = report.read_text() if report.exists() else ""
    return args, done.stderr, summary_args(tmp, env_lines, extra, here, data)


def summary_args(tmp: Path, env_lines: str, extra: dict[str, str] | None, here: Path, data: Path) -> str:
    """What run.sh would hand the store: the resolved SUMMARY_MODEL, read from run.sh's own echo of it (a dry run of the store command)."""
    store_stub = tmp / "store-stub"
    store_stub.mkdir(exist_ok=True)
    uv = store_stub / "uv"
    uv.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$STORE_REPORT"\nexit 0\n')
    uv.chmod(0o755)
    report = tmp / "store-report.txt"
    report.unlink(missing_ok=True)
    env = {**os.environ, "HOME": str(tmp / "home"), "MARGIN_DATA_DIR": str(data), "ONLY": "store", "STORE_PORT": "1", "MARGIN_RUNTIME": "", "SUMMARIZER": "1", "STORE_REPORT": str(report),
           "PATH": f"{store_stub}:{os.environ['PATH']}", "MARGIN_PYTHON": "", **(extra or {})}
    for var in ("MODEL", "MODELS", "SUMMARY_MODEL", "SUMMARY_FILE", "MODEL_FILE"):
        if not extra or var not in extra:
            env.pop(var, None)
    subprocess.run(["/bin/bash", str(here / "run.sh")], capture_output=True, text=True, env=env, timeout=60, check=False, cwd=here)
    for _ in range(50):
        if report.exists() and report.read_text():
            break
        subprocess.run(["sleep", "0.1"], check=False)
    return report.read_text() if report.exists() else ""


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
