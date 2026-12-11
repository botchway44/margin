"""run.sh's wiring of the llama-server wrap (C-166 S8): the server really starts under the profile, and a profile that cannot be built never blocks startup.

A copy of run.sh in a temp folder, a stub `llama-server` that tries to write and reports what happened, the real store source through a link, and
`MARGIN_PYTHON` so no uv is needed. ONLY=model: no store is started.
"""

from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
from pathlib import Path

import pytest

SANDBOX_EXEC = "/usr/bin/sandbox-exec"
REPO = Path(__file__).resolve().parents[2]
pytestmark = pytest.mark.skipif(not os.path.exists(SANDBOX_EXEC), reason="sandbox-exec is not on this machine")

STUB = """#!/bin/sh
echo started > "$REPORT"
echo PWNED >> "$DATA/prefs.json" 2>/dev/null && echo prefs-written >> "$REPORT" || echo prefs-refused >> "$REPORT"
echo x >> "$RUNSH" 2>/dev/null && echo runsh-written >> "$REPORT" || echo runsh-refused >> "$REPORT"
echo x > "$DIST/x.js" 2>/dev/null && echo dist-written >> "$REPORT" || echo dist-refused >> "$REPORT"
echo x >> "$LIB" 2>/dev/null && echo lib-written >> "$REPORT" || echo lib-refused >> "$REPORT"
echo x > "$BREW_BIN/evil-link" 2>/dev/null && echo brewbin-written >> "$REPORT" || echo brewbin-refused >> "$REPORT"
echo x > "$UV_BIN/uv-evil" 2>/dev/null && echo uvbin-written >> "$REPORT" || echo uvbin-refused >> "$REPORT"
[ -d "$HOOKS" ] && { echo x > "$HOOKS/pre-commit" 2>/dev/null && echo hooks-written >> "$REPORT" || echo hooks-refused >> "$REPORT"; }
echo x > "$PY_BIN/py-evil" 2>/dev/null && echo pybin-written >> "$REPORT" || echo pybin-refused >> "$REPORT"
[ -d "$GITCOMMON" ] && { echo x > "$GITCOMMON/margin-evil" 2>/dev/null && echo gitconfig-written >> "$REPORT" || echo gitconfig-refused >> "$REPORT"; }
echo x > "$GGML_LIB/libggml.evil" 2>/dev/null && echo ggml-written >> "$REPORT" || echo ggml-refused >> "$REPORT"
mkdir -p "$DATA/workspaces/w/chats/c/work" && echo ok > "$DATA/workspaces/w/chats/c/work/a.txt" && echo work-written >> "$REPORT" || echo work-refused >> "$REPORT"
"""


def spare_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def git_worktree(tmp: Path) -> Path:
    """`here` as a git worktree of a repository elsewhere: its hooks live in that repository's .git, outside the folder run.sh protects."""
    main = tmp / "mainrepo"
    main.mkdir()
    git = ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-C", str(main)]
    subprocess.run([*git, "init", "-q"], check=True)
    subprocess.run([*git, "commit", "-q", "--allow-empty", "-m", "x"], check=True)
    subprocess.run([*git, "worktree", "add", "-q", str(tmp / "here")], check=True)
    return main / ".git" / "hooks"


def run_it(tmp: Path, data_name: str, *, worktree: bool = False) -> tuple[subprocess.CompletedProcess[str], str]:
    hooks = git_worktree(tmp) if worktree else tmp / "no-hooks"
    here = tmp / "here"
    (here / "store").mkdir(parents=True, exist_ok=True)
    (here / "scripts").mkdir(exist_ok=True)
    (here / "ui" / "apps" / "chat" / "dist").mkdir(parents=True, exist_ok=True)
    (here / "store" / "src").symlink_to(REPO / "store" / "src")
    (here / "run.sh").write_text((REPO / "run.sh").read_text())
    (here / "scripts" / "memory.sh").write_text("#!/bin/sh\nexit 0\n")
    real = tmp / "Cellar" / "llama.cpp" / "1" / "bin" / "llama-server"  # a Homebrew layout: a link in bin/ to the version folder, whose lib/ holds the libraries
    real.parent.mkdir(parents=True)
    (real.parent.parent / "lib").mkdir()
    (real.parent.parent / "lib" / "libllama.dylib").write_text("lib")
    real.write_text(STUB)
    real.chmod(0o755)
    stub = tmp / "bin" / "llama-server"
    stub.parent.mkdir()
    stub.symlink_to(real)
    model = tmp / "m.gguf"
    model.write_text("x")
    data = tmp / data_name
    data.mkdir()
    (data / "prefs.json").write_text("{}")
    (data / "workspaces" / "w" / "chats" / "c" / "work").mkdir(parents=True)
    # Homebrew's other two places: its bin/ (a swapped link would make the next start run unwrapped) and a library folder the server loads from opt/ (a link into Cellar)
    ggml = tmp / "Cellar" / "ggml" / "1"
    (ggml / "lib").mkdir(parents=True)
    (tmp / "opt").mkdir()
    (tmp / "opt" / "ggml").symlink_to(ggml)
    fake_tools = tmp / "tools"
    fake_tools.mkdir()
    (fake_tools / "otool").write_text(f"#!/bin/sh\necho '{real}:'\necho '\t{tmp}/opt/ggml/lib/libggml.1.dylib (compatibility version 1.0.0)'\necho '\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0)'\n")
    (fake_tools / "otool").chmod(0o755)
    # run.sh puts these first on PATH, so this is where it will find `uv`; the stub tries to write a file there (and the test removes it if the wrap let it)
    found = shutil.which("uv", path=f"/opt/homebrew/opt/node@24/bin:{Path.home()}/.local/bin:/opt/homebrew/bin:{os.environ['PATH']}")
    if found is None:
        pytest.skip("uv is not installed here")
    uv_dir = Path(found).parent
    report = tmp / "report.txt"
    env = {**os.environ, "PATH": f"{fake_tools}:{os.environ['PATH']}", "BREW_BIN": str(stub.parent), "GGML_LIB": str(ggml / "lib"), "UV_BIN": str(uv_dir), "HOOKS": str(hooks), "PY_BIN": str(Path(sys.executable).parent), "GITCOMMON": str(hooks.parent), "MARGIN_DATA_DIR": str(data), "MARGIN_PYTHON": sys.executable, "ONLY": "model", "PORT": str(spare_port()), "MODEL": str(model), "LLAMA_SERVER": str(stub), "REPORT": str(report), "DATA": str(data), "RUNSH": str(here / "run.sh"), "DIST": str(here / "ui" / "apps" / "chat" / "dist"), "LIB": str(real.parent.parent / "lib" / "libllama.dylib"), "MARGIN_RUNTIME": "", "SUMMARIZER": "0"}
    try:
        done = subprocess.run(["/bin/bash", str(here / "run.sh")], capture_output=True, text=True, env=env, timeout=120, check=False, cwd=here)
    finally:
        (uv_dir / "uv-evil").unlink(missing_ok=True)  # only there if the wrap did not hold
        (Path(sys.executable).parent / "py-evil").unlink(missing_ok=True)
    return done, report.read_text() if report.exists() else ""


def test_run_sh_starts_the_server_under_the_profile(tmp_path: Path) -> None:
    done, report = run_it(tmp_path.resolve(), "data")
    assert "started" in report, done.stderr
    assert "prefs-refused" in report and "work-written" in report
    assert "runsh-refused" in report and "dist-refused" in report  # the whole code folder, the served page included
    assert "lib-refused" in report  # the install's libraries, not only the folder the binary sits in
    assert "brewbin-refused" in report  # C-268: Homebrew's bin/ holds the link run.sh follows next time
    assert "pybin-refused" in report  # the folder of the python run.sh runs ("$PY" dropped from the loop was not caught before)
    assert "uvbin-refused" in report  # C-268: the folder of the program run.sh starts next (uv)
    assert "ggml-refused" in report  # C-268: the library folder the binary loads from opt/ (a link into Cellar)
    assert "wrap: off" not in done.stderr


def test_a_profile_that_cannot_be_built_starts_the_server_unwrapped_with_one_line_and_the_reason(tmp_path: Path) -> None:
    done, report = run_it(tmp_path.resolve(), 'da"ta')
    assert "started" in report and "prefs-written" in report  # unwrapped, as before
    notice = [ln for ln in done.stderr.splitlines() if "llama-server wrap: off" in ln]
    assert len(notice) == 1 and "quote" in notice[0].lower(), done.stderr  # says why, not only that


def test_in_a_git_worktree_the_main_repositorys_hooks_are_read_only_too(tmp_path: Path) -> None:
    """C-268: a hook written there runs the next time anyone commits, outside the sandbox. A worktree's `.git` is a file that points at the main repository's."""
    done, report = run_it(tmp_path.resolve(), "data", worktree=True)
    assert "started" in report, done.stderr
    assert "hooks-refused" in report and "hooks-written" not in report
    assert "gitconfig-refused" in report and "gitconfig-written" not in report  # Opus review of #499: the whole shared .git, not only hooks/
