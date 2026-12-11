"""Workspaces slice W1 (docs/plans/workspaces.md section 4.3): chatdirs.py is the ONE place that names the folders of the data folder.

A source file that builds `<data> / "chats"` (or notebooks, workspaces, outputs, ...) by itself fails this test, so a second copy of a path
can never grow back."""

import re
from pathlib import Path

SRC = Path(__file__).resolve().parent.parent / "src" / "chatstore"
# the names of the data folder's own top-level folders, joined to a path with `/` or named in a default
FORBIDDEN = re.compile(r"""/\s*["'](chats|notebooks|episodes|workspaces|outputs|claude-run|schedule|migrations|trash|cache)["']""")
# other ways to build the same path: os.path.join(root, "chats") or f-string / string-concatenation forms like f"{root}/chats/{conv}"
FORBIDDEN_OTHER = re.compile(
    r"""(?:os\.path\.join\([^)]*["'](chats|notebooks|episodes|workspaces|outputs|claude-run|schedule|migrations|trash|cache)["'])"""
    r"""|f["'][^"']*\{[^}]+\}/(?:chats|notebooks|episodes|workspaces|outputs|claude-run|schedule|migrations|trash|cache)(?:/|["'])"""
    r"""|["'][^"']*\{[^}]+\}/(?:chats|notebooks|episodes|workspaces|outputs|claude-run|schedule|migrations|trash|cache)(?:/|["'])""")
# the file that is allowed to say it, and nothing else
ALLOWED = {"chatdirs.py"}


def offences(root: Path) -> list[str]:
    found: list[str] = []
    for path in sorted(root.rglob("*.py")):
        if path.name in ALLOWED:
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if (FORBIDDEN.search(line) or FORBIDDEN_OTHER.search(line)) and not line.lstrip().startswith("#"):
                found.append(f"{path.relative_to(root)}:{number}: {line.strip()[:100]}")
    return found


def test_no_module_but_chatdirs_builds_a_data_folder_path() -> None:
    assert offences(SRC) == []


def test_the_check_can_fail(tmp_path: Path) -> None:
    """A positive control: a planted `/ "chats"` is found, in the style the real code uses."""
    (tmp_path / "ok.py").write_text('x = base / "something"\n', encoding="utf-8")
    assert offences(tmp_path) == []
    (tmp_path / "bad.py").write_text('def f(root):\n    return root / "chats" / conv\n', encoding="utf-8")
    assert len(offences(tmp_path)) == 1 and "bad.py:2" in offences(tmp_path)[0]
    (tmp_path / "bad2.py").write_text("x = root / 'notebooks'\n", encoding="utf-8")
    assert len(offences(tmp_path)) == 2
    (tmp_path / "chatdirs.py").write_text('x = root / "chats"\n', encoding="utf-8")
    assert len(offences(tmp_path)) == 2  # the one allowed file may


def test_os_path_join_form_is_caught(tmp_path: Path) -> None:
    """A positive control: os.path.join(root, "chats") is found."""
    (tmp_path / "ok.py").write_text('x = os.path.join(base, "other")\n', encoding="utf-8")
    assert offences(tmp_path) == []
    (tmp_path / "bad.py").write_text('import os\ndef f(root):\n    return os.path.join(root, "chats")\n', encoding="utf-8")
    assert len(offences(tmp_path)) == 1 and "bad.py:3" in offences(tmp_path)[0]


def test_fstring_form_is_caught(tmp_path: Path) -> None:
    """A positive control: f"{root}/chats/{conv}" is found."""
    (tmp_path / "ok.py").write_text('x = f"{base}/other/{conv}"\n', encoding="utf-8")
    assert offences(tmp_path) == []
    (tmp_path / "bad.py").write_text('def f(root, conv):\n    return f"{root}/chats/{conv}"\n', encoding="utf-8")
    assert len(offences(tmp_path)) == 1 and "bad.py:2" in offences(tmp_path)[0]


def test_harmless_strings_do_not_match(tmp_path: Path) -> None:
    """A negative control: a harmless string or variable named chats must NOT match."""
    (tmp_path / "ok.py").write_text('chats = "chats are fun"\n', encoding="utf-8")
    assert offences(tmp_path) == []