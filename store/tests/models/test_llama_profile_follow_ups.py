"""C-268: tests that kill two planted breaks the #480 review found alive: `_holds` reduced to plain equality, and `main` naming the data folder as given only."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

from chatstore.fence_profile import ProfileError
from chatstore.llama_profile import llama_profile, main

SANDBOX_EXEC = "/usr/bin/sandbox-exec"


def test_a_code_folder_above_the_data_folder_is_refused_in_any_case() -> None:
    """`_holds` is "equal or above", not "equal": a code folder that is a parent of the data folder would be write-denied over the data folder's own allow rules."""
    home, data = Path("/Volumes/Data/me"), Path("/Volumes/Data/me/.margin")
    for parent in ("/Volumes/Data/me/.margin", "/Volumes/Data", "/VOLUMES/data/ME/.margin", "/Volumes/DATA/Me/.MARGIN"):
        with pytest.raises(ProfileError):
            llama_profile(data_dir=data, aliases=[], code_dirs=[Path(parent)], home=home)


def test_a_code_folder_beside_the_data_folder_is_accepted() -> None:
    home, data = Path("/Volumes/Data/me"), Path("/Volumes/Data/me/.margin")
    text = llama_profile(data_dir=data, aliases=[], code_dirs=[Path("/Volumes/Data/me/.margin-code"), Path("/Volumes/Data/me/code")], home=home)
    assert '(deny file-write* (subpath "/Volumes/Data/me/code"))' in text


def _linked(tmp_path: Path) -> tuple[Path, Path, Path]:
    """A data folder and a home folder that are reached through links, with no other name for them."""
    real = (tmp_path / "real").resolve()
    (real / "data").mkdir(parents=True)
    (real / "home").mkdir()
    (real / "code").mkdir()
    links = tmp_path / "links"
    links.mkdir()
    (links / "data").symlink_to(real / "data")
    (links / "home").symlink_to(real / "home")
    return real, links, tmp_path


def test_main_names_a_data_folder_that_is_a_link_by_where_it_really_is(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    real, links, _ = _linked(tmp_path)
    assert main(["--print", "--data-dir", str(links / "data"), "--code-dir", str(real / "code"), "--home", str(links / "home")]) == 0
    text = capsys.readouterr().out.splitlines()
    assert f'(deny file-write* (subpath "{real / "data"}"))' in text, "the kernel judges the real path: only the link was named"
    assert f'(deny file-write* (literal "{real / "home" / ".zshrc"}"))' in text


@pytest.mark.skipif(not os.access(SANDBOX_EXEC, os.X_OK), reason="sandbox-exec is missing")
def test_a_write_through_the_real_path_of_a_linked_data_folder_is_refused_under_the_real_sandbox(tmp_path: Path) -> None:
    real, links, _ = _linked(tmp_path)
    (real / "data" / "prefs.json").write_text("{}")
    done = subprocess.run(
        [SANDBOX_EXEC, "-p", _profile(links, real), "/bin/sh", "-c", f"echo x > '{real / 'data' / 'prefs.json'}'"],
        capture_output=True, text=True, check=False,
    )
    assert done.returncode != 0 and (real / "data" / "prefs.json").read_text() == "{}"


def _profile(links: Path, real: Path) -> str:
    import contextlib
    import io

    buffer = io.StringIO()
    with contextlib.redirect_stdout(buffer):
        assert main(["--print", "--data-dir", str(links / "data"), "--code-dir", str(real / "code"), "--home", str(links / "home")]) == 0
    return buffer.getvalue()
