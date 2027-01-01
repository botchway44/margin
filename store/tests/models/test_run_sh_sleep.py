"""run.sh asks llama-server to unload an idle model (IDLE_SLEEP), only when that llama-server can. A copy of run.sh, a stub llama-server that records its arguments."""

from __future__ import annotations

import os
import socket
import subprocess
import sys
from pathlib import Path

import pytest
from repo_paths import REPO

STUB = """#!/bin/sh
[ "$1" = "--help" ] && {{ echo "{help}"; exit 0; }}
echo "$@" > "{report}"
"""


def started_with(tmp: Path, help_text: str, **env: str) -> str:
    here = tmp / "here"
    (here / "store").mkdir(parents=True)
    (here / "scripts").mkdir()
    (here / "ui" / "apps" / "chat" / "dist").mkdir(parents=True)
    (here / "store" / "src").symlink_to(REPO / "store" / "src")
    (here / "run.sh").write_text((REPO / "run.sh").read_text())
    (here / "scripts" / "memory.sh").write_text("#!/bin/sh\nexit 0\n")
    report = tmp / "args"
    server = tmp / "llama-server"
    server.write_text(STUB.format(help=help_text, report=report))
    server.chmod(0o755)
    (tmp / "m.gguf").write_text("x")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    # the stub writes into the temp folder, which the sandbox profile of run.sh allows
    subprocess.run(["bash", str(here / "run.sh")], capture_output=True, text=True, timeout=60, check=False,
                   env={"PATH": os.environ["PATH"], "HOME": str(tmp), "ONLY": "model", "PORT": str(port), "LLAMA_SERVER": str(server),
                        "MODEL": str(tmp / "m.gguf"), "MARGIN_DATA_DIR": str(tmp / "data"), "MARGIN_PYTHON": sys.executable, **env})
    return report.read_text()


HELP = "--sleep-idle-seconds SECONDS"


@pytest.mark.parametrize(("help_text", "env", "expected"), [
    (HELP, {}, "--sleep-idle-seconds 600"),
    (HELP, {"IDLE_SLEEP": "1800"}, "--sleep-idle-seconds 1800"),
    (HELP, {"IDLE_SLEEP": "0"}, None),
    ("an older server", {}, None),
])
def test_idle_sleep(tmp_path: Path, help_text: str, env: dict[str, str], expected: str | None) -> None:
    args = started_with(tmp_path, help_text, **env)
    assert "--metrics" in args
    if expected is None:
        assert "--sleep-idle-seconds" not in args
    else:
        assert expected in args
