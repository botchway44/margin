"""The generic modules know no vendor by name (AGENTS.md section 1). A vendor name there means behaviour has been written around one
example. Legitimate vendor code (the Google connector, its OAuth and Keychain account names) lives in other files; the few places a
generic file must name one are listed, with the reason, in vendor-names-allowlist.txt."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "store" / "src" / "chatstore"
VENDORS = ("google", "gmail", "slack", "notion", "figma", "microsoft", "github", "jira", "dropbox", "outlook", "icloud", "onedrive")
GENERIC = ["notebook.py", "notebook_rank.py", "notebook_resume.py", "schedule.py", "agent_run.py", "server.py", "privacy.py", "chat_tools.py",
           "toolcalls.py", "episodes.py", "memory.py", "summarize.py", "workspace_notes.py", "notebook_restore.py", "notebook_rebuild.py", "pins_keep.py", "consolidate.py", "traces.py", "taskchat.py", "runchat.py",
           "connectors/base.py", "toolsources/base.py", "toolsources/builtin.py", "toolsources/catalog.py", "toolsources/jobtools.py"]


def allowed() -> set[tuple[str, str]]:
    out = set()
    for line in (Path(__file__).parent / "vendor-names-allowlist.txt").read_text().splitlines():
        if line.strip() and not line.startswith("#"):
            path, word, why = (part.strip() for part in line.split("|", 2))
            assert why, f"the allowlist line for {path} {word} needs a reason"
            out.add((path, word))
    return out


def test_no_vendor_names_in_generic_code() -> None:
    ok = allowed()
    found = []
    for name in GENERIC:
        text = (SRC / name).read_text().lower()
        for word in VENDORS:
            if re.search(rf"\b{word}", text) and (f"store/src/chatstore/{name}", word) not in ok:
                found.append(f"{name}: {word}")
    assert not found, "vendor names in generic code (use a connector's own metadata, or list it with a reason): " + ", ".join(found)


def test_every_allowlist_line_is_still_needed() -> None:
    for path, word in allowed():
        assert re.search(rf"\b{word}", (ROOT / path).read_text().lower()), f"{path} no longer says {word}: remove its line"
