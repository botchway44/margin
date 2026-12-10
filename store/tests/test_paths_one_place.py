"""Workspaces slice W1 (docs/plans/workspaces.md section 4.3): chatdirs.py is the ONE place that names the folders of the data folder.

A source file that builds `<data> / "chats"` (or notebooks, workspaces, outputs, ...) by itself fails this test, so a second copy of a path
can never grow back."""

import re
from pathlib import Path

SRC = Path(__file__).resolve().parent.parent / "src" / "chatstore"
# the names of the data folder's own top-level folders, joined to a path with `/` or named in a default
FOLDER_NAMES = ("chats", "notebooks", "episodes", "workspaces", "outputs", "claude-run", "schedule", "migrations", "trash", "cache")
FOLDER_ALTERNATION = "|".join(FOLDER_NAMES)
FORBIDDEN = re.compile(rf"""/\s*["']({FOLDER_ALTERNATION})["']""")
FORBIDDEN_JOIN = re.compile(rf"""os\.path\.join\([^)]*["']({FOLDER_ALTERNATION})["'][^)]*\)""")
FORBIDDEN_FSTRING = re.compile(rf"""f["'][^"']*\/({FOLDER_ALTERNATION})\/|f["'][^"']*\/({FOLDER_ALTERNATION})["']""")
# the file that is allowed to say it, and nothing else
ALLOWED = {"chatdirs.py"}


def offences(root: Path) -> list[str]:
    found: list[str] = []
    for path in sorted(root.rglob("*.py")):
        if path.name in ALLOWED:
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if line.lstrip().startswith("#"):
                continue
            if FORBIDDEN.search(line) or FORBIDDEN_JOIN.search(line) or FORBIDDEN_FSTRING.search(line):
                found.append(f"{path.relative_to(root)}:{number}: {line.strip()[:100]}")
    return found


def test_no_module_but_chatdirs_builds_a_data_folder_path():
    assert offences(SRC) == []


def test_the_check_can_fail(tmp_path: Path):
    """A positive control: a planted `/ "chats"` is found, in the style the real code uses."""
    (tmp_path / "ok.py").write_text('x = base / "something"\n', encoding="utf-8")
    assert offences(tmp_path) == []
    (tmp_path / "bad.py").write_text('def f(root):\n    return root / "chats" / conv\n', encoding="utf-8")
    assert len(offences(tmp_path)) == 1 and "bad.py:2" in offences(tmp_path)[0]
    (tmp_path / "bad2.py").write_text("x = root / 'notebooks'\n", encoding="utf-8")
    assert len(offences(tmp_path)) == 2
    (tmp_path / "chatdirs.py").write_text('x = root / "chats"\n', encoding="utf-8")
    assert len(offences(tmp_path)) == 2  # the one allowed file may

    # os.path.join style
    (tmp_path / "bad3.py").write_text('import os\nx = os.path.join(base, "chats")\n', encoding="utf-8")
    assert len(offences(tmp_path)) == 3
    # f-string style
    (tmp_path / "bad4.py").write_text('x = f"{root}/chats/{id}"\n', encoding="utf-8")
    assert len(offences(tmp_path)) == 4
    # look-alikes that must NOT match
    (tmp_path / "ok2.py").write_text('import os\nx = os.path.join(base, "something")\n', encoding="utf-8")
    (tmp_path / "ok3.py").write_text('x = f"{root}/other/x"\n', encoding="utf-8")
    assert len(offences(tmp_path)) == 4
