"""C-474: a command a person approved reads and writes a folder outside the working folder, in the REAL macOS sandbox; without the approval it cannot.
Only a FAKE home and throwaway folders (headless_rig.py): the owner's real home, data folder and live ports are never touched.
Run it with `MARGIN_REAL_SANDBOX_TESTS=1` (CI does not set it)."""

from __future__ import annotations

import os
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest
from headless_rig import KEY, Rig, denied, make_rig, works_in_the_folder

from chatstore.fence_grants import Grants

REAL = os.environ.get("MARGIN_REAL_SANDBOX_TESTS") == "1"
pytestmark = pytest.mark.skipif(
    not REAL or sys.platform != "darwin" or not os.access("/usr/bin/sandbox-exec", os.X_OK),
    reason="a real-sandbox suite: set MARGIN_REAL_SANDBOX_TESTS=1 on a Mac with /usr/bin/sandbox-exec (CI does not: a hosted runner may restrict or refuse nested sandboxes)",
)


@pytest.fixture
def rig(tmp_path: Path) -> Iterator[Rig]:
    with make_rig(tmp_path) as made:
        yield made


def test_an_approved_command_reads_and_writes_a_sibling_folder_and_an_unapproved_one_cannot(rig: Rig) -> None:
    works_in_the_folder(rig)  # positive control: the fence runs commands at all
    note, target = rig.outside / "note.txt", rig.outside / "made.txt"
    assert denied(rig.run(f"cat {note}")) and denied(rig.run(f"echo x > {target}")) and not target.exists()  # control: closed without the approval
    approved = Grants(approved=True)
    assert "OUTSIDE-BYTES-3391" in rig.run(f"cat {note}", grants=approved).output
    assert rig.run(f"echo wrote > {target} && cat {target}", grants=approved).output.strip() == "wrote" and target.read_text() == "wrote\n"


def test_an_approved_command_reaches_a_secret_folder_of_the_fake_home(rig: Rig) -> None:
    key = rig.fake_home / ".ssh" / "id_test"
    assert denied(rig.run(f"cat {key}"))
    assert KEY in rig.run(f"cat {key}", grants=Grants(approved=True)).output
