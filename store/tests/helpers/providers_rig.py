"""Provider fakes moved out of test_providers.py (the summarize tests use them)."""

import json
import stat
from pathlib import Path

from chatstore.providers import Providers


def script(tmp_path: Path, name: str, body: str) -> str:
    path = tmp_path / name
    path.write_text("#!/bin/bash\n" + body)
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    return str(path)


def fake_claude(tmp_path: Path, reply="CLAUDE SUMMARY", error=False) -> str:
    payload = json.dumps({"result": reply, "is_error": error})
    return script(
        tmp_path,
        "claude",
        f"echo \"$@\" > {tmp_path}/claude.args\ncat > {tmp_path}/claude.stdin\necho '{payload}'\n",
    )


def make(tmp_path: Path, **bins) -> Providers:
    return Providers(
        tmp_path / "cfg" / "summarizer.json",
        tmp_path / "run",
        local_available=True,
        binaries=bins,
    )
