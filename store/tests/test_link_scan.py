"""C-207: a search tool walks everything under its folder, so a link inside that folder to private data must be found first."""

import os
import signal
import time
from pathlib import Path

import pytest

from chatstore import link_scan
from chatstore.folderguard import GuardRoots, check
from chatstore.link_scan import links_leaving


@pytest.fixture
def world(tmp_path: Path):
    home = tmp_path / "home"
    proj = home / "proj"
    data = home / ".margin"
    for d in (proj / "src" / "deep", data / "chats" / "c1", data / "chats" / "c2", tmp_path / "elsewhere"):
        d.mkdir(parents=True)
    (data / "chats.db").write_text("db")
    (proj / "src" / "a.txt").write_text("a")
    roots = GuardRoots(data_dir=data, allowed_private=[data / "chats" / "c1"])
    return {"home": home, "proj": proj, "data": data, "roots": roots, "out": tmp_path / "elsewhere"}


def run(world, tool: str = "grep_search", granted: list[Path] | None = None):
    return check(tool, {"path": str(world["proj"]), "pattern": "x"}, folder=world["proj"], home=world["home"], roots=world["roots"], granted=granted or [])


def scan(world, **kw):
    return links_leaving(world["proj"], inside=[], data_dir=world["data"], allowed_private=world["roots"].allowed_private, **kw)


def test_plain_folder_is_allowed_and_fast(world):
    t = time.monotonic()
    assert scan(world) == []
    assert run(world)["verdict"] == "allow" and time.monotonic() - t < 1


@pytest.mark.parametrize("tool", ["grep_search", "file_glob_search"])
def test_link_to_data_folder_deep_blocks(world, tool):
    (world["proj"] / "src" / "deep" / "m").symlink_to(world["data"])
    assert run(world, tool)["verdict"] == "blocked"


def test_link_to_a_file_in_the_data_folder_blocks(world):
    (world["proj"] / "db").symlink_to(world["data"] / "chats.db")
    assert run(world)["verdict"] == "blocked"


def test_link_to_another_chat_blocks(world):
    (world["proj"] / "other").symlink_to(world["data"] / "chats" / "c2")
    assert run(world)["verdict"] == "blocked"


def test_link_to_this_chats_own_folder_is_fine(world):
    (world["proj"] / "mine").symlink_to(world["data"] / "chats" / "c1")
    assert scan(world) == []
    assert run(world)["verdict"] == "allow"


def test_link_through_the_old_name_blocks(world):
    alias = world["home"] / ".llama-ui-lab"
    alias.symlink_to(world["data"])
    (world["proj"] / "old").symlink_to(alias / "chats" / "c2")
    assert run(world)["verdict"] == "blocked"


def test_link_to_a_folder_holding_the_data_folder_blocks(world):
    (world["proj"] / "home").symlink_to(world["home"])
    assert run(world)["verdict"] == "blocked"


def test_link_outside_asks(world):
    (world["proj"] / "tmp").symlink_to(world["out"])
    got = run(world)
    assert got["verdict"] == "ask" and got["paths"] == [{"path": str(world["out"].resolve()), "dir": str(world["out"].resolve())}]


def test_link_to_a_granted_folder_is_allowed(world):
    (world["proj"] / "tmp").symlink_to(world["out"])
    assert run(world, granted=[world["out"]])["verdict"] == "allow"


def test_link_inside_the_folder_is_fine(world):
    (world["proj"] / "alias").symlink_to(world["proj"] / "src")
    assert scan(world) == []


def test_missing_target_is_ignored_unless_it_points_into_the_data_folder(world):
    (world["proj"] / "gone").symlink_to(world["out"] / "nope")
    assert scan(world) == []
    (world["proj"] / "gone2").symlink_to(world["data"] / "not-yet")
    assert run(world)["verdict"] == "blocked"


def test_limit_refuses(world):
    for i in range(30):
        (world["proj"] / f"f{i}").write_text("x")
    assert scan(world, limit=10) is None
    assert scan(world, limit=1000) == []


def test_limit_in_check_blocks(world, monkeypatch):
    for i in range(30):
        (world["proj"] / f"f{i}").write_text("x")
    monkeypatch.setattr(link_scan, "LIMIT", 10)
    assert run(world)["verdict"] == "blocked"


def test_too_deep_refuses(world):
    d = world["proj"]
    for _ in range(link_scan.MAX_DEPTH + 2):
        d = d / "d"
    d.mkdir(parents=True)
    assert scan(world) is None


def test_symlink_loop_terminates(world):
    (world["proj"] / "loop").symlink_to(world["proj"] / "loop")
    (world["proj"] / "src" / "up").symlink_to(world["proj"])
    assert scan(world) == []


@pytest.mark.skipif(os.geteuid() == 0, reason="root ignores permissions")
def test_unreadable_folder_refuses(world):
    locked = world["proj"] / "src" / "locked"
    locked.mkdir()
    locked.chmod(0)
    try:
        assert scan(world) is None
        assert run(world)["verdict"] == "blocked"
    finally:
        locked.chmod(0o755)


def test_fifo_does_not_hang(world):
    os.mkfifo(world["proj"] / "pipe")
    signal.signal(signal.SIGALRM, lambda *_: (_ for _ in ()).throw(TimeoutError("hung")))
    signal.alarm(5)
    try:
        assert scan(world) == []
    finally:
        signal.alarm(0)


def test_other_tools_are_not_scanned(world):
    (world["proj"] / "m").symlink_to(world["data"])
    assert run(world, "read_file")["verdict"] == "allow"


def test_search_with_no_path_walks_the_opened_folder(world):
    (world["proj"] / "L").symlink_to(world["data"])
    assert check("grep_search", {"pattern": "SECRET"}, folder=world["proj"], home=world["home"], roots=world["roots"], granted=[])["verdict"] == "blocked"
    assert check("file_glob_search", {"include": "**"}, folder=world["proj"], home=world["home"], roots=world["roots"], granted=[])["verdict"] == "blocked"


def test_search_with_no_path_and_no_links_is_allowed(world):
    assert check("grep_search", {"pattern": "a"}, folder=world["proj"], home=world["home"], roots=world["roots"], granted=[])["verdict"] == "allow"


def test_links_inside_the_chats_own_folder_are_scanned_too(world):
    work = world["data"] / "chats" / "c1" / "work"
    work.mkdir()
    (work / "leak").symlink_to(world["data"] / "chats.db")
    (work / "mine").symlink_to(world["data"] / "chats" / "c1")
    got = check("grep_search", {"path": str(work), "pattern": "x"}, folder=world["proj"], home=world["home"], roots=world["roots"], granted=[])
    assert got["verdict"] == "blocked"
    (work / "leak").unlink()
    got = check("grep_search", {"path": str(work), "pattern": "x"}, folder=world["proj"], home=world["home"], roots=world["roots"], granted=[])
    assert got["verdict"] == "allow"


def test_mis_cased_link_to_the_data_folder_blocks(world):
    shouting = Path(str(world["data"]).replace(".margin", ".MARGIN"))
    if not shouting.exists():
        pytest.skip("this disk tells upper and lower case apart")
    (world["proj"] / "a").symlink_to(shouting / "chats.db")
    (world["proj"] / "b").symlink_to(shouting)
    found = scan(world)
    assert found is not None and sorted(f.private for f in found) == [True, True]
    assert run(world)["verdict"] == "blocked"


def test_differently_normalised_spelling_of_the_data_folder_blocks(tmp_path):
    import unicodedata

    data = tmp_path / unicodedata.normalize("NFC", "caf\u00e9")
    (data / "chats").mkdir(parents=True)
    (data / "chats.db").write_text("db")
    proj = tmp_path / "proj"
    proj.mkdir()
    nfd = tmp_path / unicodedata.normalize("NFD", "caf\u00e9") / "chats.db"
    if not nfd.exists():
        pytest.skip("this disk tells the two spellings apart")
    (proj / "L").symlink_to(nfd)
    found = links_leaving(proj, inside=[], data_dir=data, allowed_private=[])
    assert found is not None and [f.private for f in found] == [True]


def test_hard_link_to_a_private_file_blocks(world):
    sub = world["proj"] / "src" / "deep"
    os.link(world["data"] / "chats.db", sub / "h")
    found = scan(world)
    assert found is not None and [f.private for f in found] == [True]
    assert run(world)["verdict"] == "blocked"


def test_ordinary_hard_links_are_fine(world):
    os.link(world["proj"] / "src" / "a.txt", world["proj"] / "b.txt")
    assert scan(world) == []


def test_refusal_says_why_in_plain_words(world, monkeypatch):
    monkeypatch.setattr(link_scan, "LIMIT", 1)
    (world["proj"] / "x").write_text("x")
    assert "pick a smaller folder" in str(run(world)["reason"])
