"""A chat in an implicit workspace (and a chat with no workspace yet) is given exactly the notes it was given before workspaces existed
(docs/plans/workspaces.md section 5: "identical to today"). `golden/memory-implicit.json` was captured from origin/main BEFORE the loader change."""

from __future__ import annotations

import json
from pathlib import Path

from memory_golden import scenarios
from repo_paths import GOLDEN as GOLDEN_FOLDER

GOLDEN = GOLDEN_FOLDER / "memory-implicit.json"


def test_implicit_workspace_notes_are_byte_identical_to_the_golden(tmp_path: Path):
    golden = json.loads(GOLDEN.read_text(encoding="utf-8"))
    now = scenarios(tmp_path)
    assert sorted(now) == sorted(golden)
    for name in golden:
        assert now[name]["text"] == golden[name]["text"], name
        assert now[name]["parts"] == golden[name]["parts"], name
