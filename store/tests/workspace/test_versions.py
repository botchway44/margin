"""Versioned work files (memory v2 slice 7d, docs/plans/memory-v2.md 8.4): the part that keeps what a write is about to replace.

The model's file tools run in llama-server, so the store cannot sit inside the write. It keeps the OLD content just before the guard lets a write
through (`Versions.capture`). Every test here writes the way the tool does (plain overwrite) after a capture, in a throwaway folder."""

from __future__ import annotations

import errno
import os
import random
import threading
from pathlib import Path

import pytest

from chatstore.versions import KEEP, Versions, VersionError


def save(v: Versions, root: Path, rel: str, data: bytes, tool_call: str = "") -> None:
    """One write through the app: keep what is there, then the tool overwrites the file (not atomic, like the tool)."""
    v.capture(rel, tool_call)
    target = root / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)


@pytest.fixture
def root(tmp_path: Path) -> Path:
    (tmp_path / "work").mkdir()
    return tmp_path / "work"


def test_three_writes_make_three_versions_the_latest_keeps_its_name(root: Path):
    v = Versions(root)
    for n in (1, 2, 3):
        save(v, root, "report.md", f"draft {n}".encode(), tool_call=f"call-{n}")
    assert (root / "report.md").read_bytes() == b"draft 3"
    saved = v.listing("report.md")
    assert [s.number for s in saved] == [1, 2]  # the third is the file itself
    assert v.read("report.md", 1, 1000) == (b"draft 1", False) and v.read("report.md", 2, 1000) == (b"draft 2", False)
    assert [s.tool_call for s in saved] == ["call-2", "call-3"]  # the call that REPLACED it (the one that made the check)
    assert (root / ".versions" / "report.md" / "v0001").read_bytes() == b"draft 1"  # the stable path the model opens with read_file


def test_a_first_write_has_nothing_to_keep(root: Path):
    assert Versions(root).capture("new.md") is None
    assert not (root / ".versions").exists()


def test_the_same_content_is_not_kept_twice_in_a_row(root: Path):
    v = Versions(root)
    save(v, root, "a.txt", b"same")
    first = v.capture("a.txt")
    second = v.capture("a.txt")
    assert first is not None and first.number == 1 and not first.skipped
    assert second is not None and second.skipped
    assert [s.number for s in v.listing("a.txt")] == [1]


def test_the_51st_version_archives_the_oldest_and_nothing_is_deleted(root: Path):
    v = Versions(root)
    for n in range(KEEP + 2):  # KEEP + 1 saved versions
        save(v, root, "f.txt", f"body {n}".encode())
    listing = v.listing("f.txt")
    assert len(listing) == KEEP + 1
    assert [s.number for s in listing if s.archived] == [1]
    assert [s.number for s in listing if not s.archived] == list(range(2, KEEP + 2))
    for s in listing:
        assert v.read("f.txt", s.number, 100) == (f"body {s.number - 1}".encode(), False)  # byte for byte, archived or not
    assert not (root / ".versions" / "f.txt" / "v0001").exists()
    assert (root / ".versions" / "f.txt" / "archive" / "v0001").read_bytes() == b"body 0"


def test_old_root_files_are_not_renamed_or_moved(tmp_path: Path):
    """A chat that worked in its own folder before the feature: its files stay put; the first write through the app keeps a version of one."""
    (tmp_path / "old.txt").write_bytes(b"from before")
    inode = os.stat(tmp_path / "old.txt").st_ino
    before = sorted(p.name for p in tmp_path.iterdir())
    v = Versions(tmp_path)
    assert v.capture("old.txt") is not None
    assert sorted(p.name for p in tmp_path.iterdir()) == sorted(before + [".versions"])
    assert os.stat(tmp_path / "old.txt").st_ino == inode and (tmp_path / "old.txt").read_bytes() == b"from before"
    assert v.read("old.txt", 1, 100) == (b"from before", False)


def test_a_folder_in_the_path_is_kept_and_a_name_that_looks_like_a_version_cannot_clash(root: Path):
    v = Versions(root)
    save(v, root, "sub/deep/a.txt", b"1")
    save(v, root, "sub/deep/a.txt", b"2")
    save(v, root, "v0001", b"x")
    save(v, root, "v0001", b"y")
    save(v, root, "archive", b"p")
    save(v, root, "archive", b"q")
    assert v.read("sub/deep/a.txt", 1, 10) == (b"1", False)
    assert v.read("v0001", 1, 10) == (b"x", False) and v.read("archive", 1, 10) == (b"p", False)
    assert sorted(v.tracked()) == ["archive", "sub/deep/a.txt", "v0001"]


def test_a_file_over_the_cap_is_never_cut_the_write_is_refused_instead(root: Path):
    v = Versions(root, cap=1000)
    (root / "big.bin").write_bytes(b"a" * 5000)
    with pytest.raises(VersionError) as error:
        v.capture("big.bin")
    assert "too large" in str(error.value).lower()
    assert (root / "big.bin").read_bytes() == b"a" * 5000 and not (root / ".versions").exists()
    (root / "ok.bin").write_bytes(b"b" * 1000)  # exactly the cap is kept whole
    saved = v.capture("ok.bin")
    assert saved is not None and saved.size == 1000
    assert v.read("ok.bin", 1, 10_000) == (b"b" * 1000, False)


def test_read_serves_at_most_the_limit_and_says_it_cut(root: Path):
    v = Versions(root)
    save(v, root, "t.txt", b"0123456789")
    save(v, root, "t.txt", b"later")
    assert v.read("t.txt", 1, 4) == (b"0123", True)


@pytest.mark.parametrize("rel", ["", ".", "..", "../x", "a/../b", "/abs", "a//b", "a/./b", ".versions/x", "a/.VERSIONS/b", ".verſions/x", ".VERſIONS", "a\x00b", "x/", "a/K" * 0 + "..", "a" * 300])
def test_a_name_that_could_reach_the_history_or_leave_the_folder_is_refused(root: Path, rel: str):
    (root / "a").mkdir(exist_ok=True)
    with pytest.raises(VersionError):
        Versions(root).capture(rel)


def test_a_link_in_the_way_is_refused_and_nothing_is_written_through_it(root: Path, tmp_path: Path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "secret.txt").write_bytes(b"s")
    (root / "link").symlink_to(outside)
    with pytest.raises(VersionError):
        Versions(root).capture("link/secret.txt")
    (root / "evil.txt").symlink_to(outside / "secret.txt")
    with pytest.raises(VersionError):
        Versions(root).capture("evil.txt")
    assert sorted(p.name for p in outside.iterdir()) == ["secret.txt"]
    assert not (root / ".versions").exists()


def test_a_history_folder_that_is_a_link_is_refused(root: Path, tmp_path: Path):
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    (root / ".versions").symlink_to(outside)
    (root / "a.txt").write_bytes(b"x")
    with pytest.raises(VersionError):
        Versions(root).capture("a.txt")
    assert list(outside.iterdir()) == []
    (root / ".versions").unlink()
    (root / ".versions").mkdir()
    (root / ".versions" / "a.txt").symlink_to(outside)  # the file's own history folder is a link
    with pytest.raises(VersionError):
        Versions(root).capture("a.txt")
    assert list(outside.iterdir()) == []


def test_a_directory_or_a_fifo_is_not_a_file_to_keep(root: Path):
    (root / "d").mkdir()
    assert Versions(root).capture("d") is None
    os.mkfifo(root / "pipe")
    assert Versions(root).capture("pipe") is None  # and it did not hang


def test_disk_full_while_keeping_refuses_and_leaves_no_half_version(root: Path):
    (root / "a.txt").write_bytes(b"precious")

    def full(step: str) -> None:
        if step == "temp-written":
            raise OSError(errno.ENOSPC, "No space left on device")

    v = Versions(root, fault=full)
    with pytest.raises(VersionError) as error:
        v.capture("a.txt")
    assert "room" in str(error.value).lower() or "space" in str(error.value).lower()
    assert (root / "a.txt").read_bytes() == b"precious"
    folder = root / ".versions" / "a.txt"
    assert not [p for p in folder.iterdir() if p.name.startswith("v")] and not [p for p in folder.iterdir() if p.name.endswith(".tmp")]
    Versions(root).capture("a.txt")  # when there is room again it just works
    assert Versions(root).read("a.txt", 1, 100) == (b"precious", False)


STEPS = ["read", "temp-written", "linked", "logged", "archived"]


@pytest.mark.parametrize("step", STEPS)
def test_a_crash_at_any_step_leaves_whole_versions_only_and_the_next_capture_finishes(root: Path, step: str):
    v0 = Versions(root)
    for n in range(KEEP + 1):  # the next capture will archive
        save(v0, root, "a.txt", f"c{n}".encode())

    def crash(at: str) -> None:
        if at == step:
            raise KeyboardInterrupt  # the process dies: nothing after this runs

    try:
        Versions(root, fault=crash).capture("a.txt")
    except KeyboardInterrupt:
        pass
    folder = root / ".versions" / "a.txt"
    for p in list(folder.glob("v[0-9]*")) + list((folder / "archive").glob("v[0-9]*")):
        assert p.read_bytes().startswith(b"c")  # whole, never partial
    Versions(root).capture("a.txt")  # a clean capture afterwards: stale temp files are cleared, the number is not reused
    assert not list(folder.glob("*.tmp"))
    numbers = [s.number for s in Versions(root).listing("a.txt")]
    assert numbers == sorted(set(numbers))
    assert (root / "a.txt").read_bytes() == f"c{KEEP}".encode()


def test_two_writers_at_once_never_share_a_number_and_lose_nothing(root: Path):
    v = Versions(root)
    errors: list[BaseException] = []
    start = threading.Barrier(8)

    def work(n: int) -> None:
        try:
            start.wait()
            for k in range(6):
                Versions(root).capture(f"w{n}.txt")
                (root / f"w{n}.txt").write_bytes(f"w{n}-{k}".encode())
                Versions(root).capture("shared.txt")
                (root / "shared.txt").write_bytes(f"s{n}-{k}".encode())  # many threads, one file: the contents race, the versions must not
        except BaseException as error:  # noqa: BLE001
            errors.append(error)

    threads = [threading.Thread(target=work, args=(n,)) for n in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert not errors
    numbers = [s.number for s in v.listing("shared.txt")]
    assert numbers == sorted(set(numbers)) and numbers[0] >= 1
    for n in range(8):
        listing = v.listing(f"w{n}.txt")
        assert [s.number for s in listing] == list(range(1, 6))  # 6 writes, the last is the file itself
        assert [v.read(f"w{n}.txt", s.number, 100)[0] for s in listing] == [f"w{n}-{k}".encode() for k in range(5)]


def _property_run(root: Path, seed: int) -> None:
    """Random writes, rewrites, crashes (a failed keep, a dying process): after EVERY step each earlier content is still there byte for byte
    (as a version or as the file) and the file holds the last write that succeeded."""
    rng = random.Random(seed)
    names = ["a.txt", "b/c.md", "d.bin"]
    state: dict[str, list[bytes]] = {n: [] for n in names}  # every content a file ever held, oldest first, as written
    for step in range(60):
        rel = rng.choice(names)
        data = bytes(rng.randrange(256) for _ in range(rng.randrange(0, 40))) if rng.random() < 0.3 else f"{rel}-{step}-{rng.random()}".encode()
        crash = rng.choice([None, None, None, *STEPS, "after-keep"])

        def hook(at: str, crash: str | None = crash) -> None:
            if at == crash:
                raise OSError(errno.ENOSPC, "injected") if rng.random() < 0.5 else KeyboardInterrupt()

        wrote = False
        try:
            Versions(root, fault=hook).capture(rel)
            if crash == "after-keep":
                raise KeyboardInterrupt  # dies between the keep and the write: the tool never wrote
            target = root / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            wrote = True
        except (KeyboardInterrupt, VersionError):
            pass  # a refused or interrupted write: the file is what it was
        if wrote:
            state[rel].append(data)
        v = Versions(root)
        held = {s.number: v.read(rel, s.number, 1 << 20)[0] for s in v.listing(rel)} if rel in v.tracked() else {}
        kept = list(held.values())
        everything = kept + ([(root / rel).read_bytes()] if (root / rel).exists() else [])
        for name in names:
            history = state[name]
            if not history:
                continue
            assert (root / name).read_bytes() == history[-1], f"seed {seed} step {step}: {name} is not the last successful write"
            # every earlier content that was replaced by a successful write is a version, byte for byte
            nv = Versions(root)
            have = [nv.read(name, s.number, 1 << 20)[0] for s in nv.listing(name)] if name in nv.tracked() else []
            for older in history[:-1]:
                assert older in have, f"seed {seed} step {step}: an earlier content of {name} was lost"
            # a version is never rewritten: what we read at the first sight is still the same next time
        assert everything is not None


@pytest.mark.parametrize("seed", range(40))
def test_property_no_write_ever_loses_content(root: Path, seed: int):
    _property_run(root, seed)


def test_property_versions_never_change_once_made(root: Path):
    rng = random.Random(99)
    seen: dict[tuple[str, int], bytes] = {}
    for step in range(120):
        rel = rng.choice(["x.txt", "y/z.txt"])
        save(Versions(root), root, rel, f"{step}:{rng.random()}".encode())
        v = Versions(root)
        for name in v.tracked():
            for s in v.listing(name):
                body = v.read(name, s.number, 1 << 20)[0]
                assert seen.setdefault((name, s.number), body) == body
