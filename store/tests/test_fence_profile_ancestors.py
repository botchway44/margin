"""C-260 and C-257 (docs/plans/shell-fence.md S3): a fenced command may stat the folders ABOVE its work folder (so `realpath` works) without
being able to list them or read their files, and the data-folder guard compares names without regard to case."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

from chatstore.fence_profile import ProfileError, profile_for
from chatstore.fence_scope import FenceScope

SANDBOX_EXEC = "/usr/bin/sandbox-exec"
REALPATH = "/bin/realpath"
WORK = "/h/.margin/workspaces/w/chats/a/work"


def scope(writable: tuple[str, ...] = (WORK,), private: tuple[str, ...] = ("/h/.margin/workspaces/w/chats/a", "/h/.margin/workspaces/w/rules.md"), names: tuple[str, ...] = ("/h/.margin", "/h/.llama-ui-lab"), extra: tuple[str, ...] = ("/code/margin",)) -> FenceScope:
    return FenceScope(
        cwd=Path(writable[0]),
        writable=tuple(Path(p) for p in writable),
        readable_private=tuple(Path(p) for p in private),
        data_names=tuple(Path(p) for p in names),
        deny_write_extra=tuple(Path(p) for p in extra),
    )


def rules(text: str) -> list[str]:
    return [ln for ln in text.splitlines() if ln.strip()]


def metadata_rules(text: str) -> list[str]:
    return [ln for ln in rules(text) if "file-read-metadata" in ln]


def test_every_folder_above_the_work_folder_inside_the_data_folder_may_be_stat_ed_by_literal_name() -> None:
    text = profile_for(scope(), Path("/tmp/s"))
    for ancestor in ("/h/.margin", "/h/.margin/workspaces", "/h/.margin/workspaces/w", "/h/.margin/workspaces/w/chats", "/h/.margin/workspaces/w/chats/a"):
        assert f'(allow file-read-metadata (literal "{ancestor}"))' in rules(text), ancestor


def test_the_metadata_rule_is_literal_only_never_a_subpath_and_never_reads_data() -> None:
    text = profile_for(scope(), Path("/tmp/s"))
    found = metadata_rules(text)
    assert found and all(ln.startswith("(allow file-read-metadata (literal ") for ln in found)
    assert not any("file-read-data" in ln for ln in rules(text))


def test_nothing_else_gets_a_metadata_rule_not_a_sibling_chat_not_home_not_root() -> None:
    text = profile_for(scope(), Path("/tmp/s"))
    for other in ("/h/.margin/workspaces/w/chats/b", "/h/.margin/workspaces/x", "/h/.margin/prefs.json", "/h/.margin/schedule", "/h", "/"):
        assert not any(f'(literal "{other}")' in ln for ln in metadata_rules(text)), other
    assert not any(f'"{WORK}"' in ln for ln in metadata_rules(text))  # the work folder itself is already readable as a subpath


def test_a_writable_folder_outside_the_data_folder_gets_no_metadata_rule() -> None:
    assert metadata_rules(profile_for(scope(writable=("/proj/work",), private=()), Path("/tmp/s"))) == []


def test_the_metadata_rule_comes_after_every_data_deny_and_before_the_code_folder_deny() -> None:
    lines = rules(profile_for(scope(), Path("/tmp/s")))
    idx = [i for i, ln in enumerate(lines) if "file-read-metadata" in ln]
    last_data_deny = max(i for i, ln in enumerate(lines) if ln.startswith("(deny file-") and "regex" not in ln and ('"/h/.margin"' in ln or '"/h/.llama-ui-lab"' in ln))
    code_deny = next(i for i, ln in enumerate(lines) if '"/code/margin"' in ln)
    assert idx and min(idx) > last_data_deny and max(idx) < code_deny


def test_the_ancestor_rules_are_the_same_text_every_time() -> None:
    assert profile_for(scope(), Path("/tmp/s")) == profile_for(scope(), Path("/tmp/s"))


@pytest.mark.parametrize("bad", ["/H", "/h/.MARGIN", "/h/.Margin", "/H/.margin", "/h/.LLAMA-UI-LAB", "/h/.llama-UI-lab"])
def test_a_writable_folder_that_is_a_data_name_in_any_case_is_refused(bad: str) -> None:
    with pytest.raises(ProfileError):
        profile_for(scope(writable=(bad,)), Path("/tmp/s"))


def test_a_scratch_folder_that_is_a_data_name_in_any_case_is_refused() -> None:
    with pytest.raises(ProfileError):
        profile_for(scope(), Path("/h/.MARGIN"))


@pytest.mark.parametrize(
    ("data", "writable"),
    [
        ("/Volumes/Data/Name/.margin", "/volumes/data/name"),  # an upper-case data name, a lower-case writable folder above it
        ("/Volumes/Data/Name/.margin", "/volumes/data/name/.margin"),
        ("/volumes/data/name/.margin", "/VOLUMES/DATA/NAME"),  # and the other way round
        ("/volumes/data/name/.margin", "/Volumes/Data/Name/.MARGIN"),
    ],
)
def test_the_data_name_and_the_writable_folder_are_compared_in_any_case_either_way(data: str, writable: str) -> None:
    with pytest.raises(ProfileError):
        profile_for(scope(writable=(writable,), names=(data,)), Path("/tmp/s"))


@pytest.mark.parametrize("ok", ["/h/.margin-notes", "/h/.marginX", "/h/.margin.bak", "/H2", "/h/.Margin-Notes"])
def test_look_alike_names_are_still_accepted(ok: str) -> None:
    assert ok in profile_for(scope(writable=(ok,)), Path("/tmp/s"))


def test_the_chats_own_work_folder_inside_the_data_folder_is_still_accepted() -> None:
    assert "chats/a/work" in profile_for(scope(), Path("/tmp/s"))


def _fenced(tmp: Path) -> tuple[Path, Path, Path, str]:
    data = (tmp / "data").resolve()
    work, mine, other = data / "workspaces" / "w" / "chats" / "a" / "work", data / "workspaces" / "w" / "chats" / "a", data / "workspaces" / "w" / "chats" / "b"
    for d in (work, other, tmp / "scratch"):
        d.mkdir(parents=True)
    (mine / "rules.md").write_text("mine")
    (other / "notes.md").write_text("theirs")
    (data / "prefs.json").write_text("{}")
    sc = FenceScope(cwd=work, writable=(work,), readable_private=(mine,), data_names=(data,), deny_write_extra=())
    return data, work, other, profile_for(sc, (tmp / "scratch").resolve())


def _run(prof: str, cwd: Path, cmd: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run([SANDBOX_EXEC, "-p", prof, "/bin/sh", "-c", cmd], capture_output=True, text=True, cwd=cwd, check=False)


@pytest.mark.skipif(not (os.path.exists(SANDBOX_EXEC) and os.path.exists(REALPATH)), reason="sandbox-exec or realpath is not on this machine")
def test_realpath_of_a_path_in_work_works_under_the_fence(tmp_path: Path) -> None:
    _data, work, _other, prof = _fenced(tmp_path)
    (work / "sub").mkdir()
    done = _run(prof, work, f"{REALPATH} '{work}/sub'")  # realpath(3) lstat's every folder above: the C-260 failure
    assert done.returncode == 0 and done.stdout.strip() == str(work / "sub")


@pytest.mark.skipif(not os.path.exists(SANDBOX_EXEC), reason="sandbox-exec is not on this machine")
def test_the_ancestors_may_be_stat_ed_but_not_listed_and_nothing_private_is_readable(tmp_path: Path) -> None:
    data, work, other, prof = _fenced(tmp_path)
    for ancestor in (data, data / "workspaces", data / "workspaces" / "w", data / "workspaces" / "w" / "chats"):
        assert _run(prof, work, f"/usr/bin/stat '{ancestor}'").returncode == 0, ancestor
        assert _run(prof, work, f"/bin/ls '{ancestor}'").returncode != 0, ancestor  # listing reads the folder's data
    assert _run(prof, work, f"/bin/cat '{other}/notes.md'").returncode != 0
    assert _run(prof, work, f"/usr/bin/stat '{other}'").returncode != 0  # a sibling chat is not an ancestor
    assert _run(prof, work, f"/bin/cat '{data}/prefs.json'").returncode != 0
    assert _run(prof, work, f"/usr/bin/stat '{data}/prefs.json'").returncode != 0
    assert _run(prof, work, f"echo x > '{data}/workspaces/w/chats/a/rules.md'").returncode != 0


@pytest.mark.skipif(not os.path.exists(SANDBOX_EXEC) or shutil.which("python3") is None, reason="sandbox-exec or python3 is not on this machine")
def test_a_venv_with_the_default_system_python_is_made_in_work(tmp_path: Path) -> None:
    _data, work, _other, prof = _fenced(tmp_path)
    python = next((p for p in ("/Library/Frameworks/Python.framework/Versions/Current/bin/python3", "/usr/local/bin/python3", "/opt/homebrew/bin/python3") if os.path.exists(p)), None)
    if python is None:
        pytest.skip("no installed python besides the one running the tests")
    done = _run(prof, work, f"'{python}' -m venv .venv")
    assert done.returncode == 0, done.stdout + done.stderr
    assert (work / ".venv" / "bin" / "pip").exists()


@pytest.mark.skipif(not os.access("/usr/bin/python3", os.X_OK) or not os.path.exists(SANDBOX_EXEC), reason="the system python3 or sandbox-exec is not on this machine")
def test_a_venv_with_the_system_python_in_usr_bin_is_made_in_work(tmp_path: Path) -> None:
    """/usr/bin/python3 is the one a Mac without any other python has (Apple's, through a developer-tools shim). The shim may refuse to start at all on a Mac with no developer tools: then there is nothing to test."""
    _data, work, _other, prof = _fenced(tmp_path)
    if subprocess.run(["/usr/bin/python3", "--version"], capture_output=True, check=False).returncode != 0:
        pytest.skip("/usr/bin/python3 does not run here (no developer tools)")
    done = _run(prof, work, "/usr/bin/python3 -m venv .venv")
    assert done.returncode == 0, done.stdout + done.stderr
    assert (work / ".venv" / "bin" / "python3").exists()
