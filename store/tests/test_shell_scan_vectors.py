"""C-444 S3: the store's shell-command scan reads the same vector file as the page's scan (ui/lib/agent-core/tests/shell-scan-vectors.test.ts)."""

from __future__ import annotations

import json
from pathlib import Path

from chatstore.folderguard import shell_paths

CASES = json.loads((Path(__file__).parent / "vectors" / "shell-scan.json").read_text(encoding="utf-8"))["cases"]


def test_the_vector_file_has_the_attack_spellings():
    ids = {c["id"] for c in CASES}
    assert len(CASES) >= 15 and {"double-slash-abs", "quoted-home-then-path", "cd-home-then-bare-name"} <= ids


def test_every_vector_holds():
    missed = [f"{c['id']}: {shell_paths(c['command'])} != {c['tokens']}" for c in CASES if shell_paths(c["command"]) != c["tokens"]]
    assert not missed, missed
