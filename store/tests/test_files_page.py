"""The Memory page's Files screens over HTTP (files_page.py): a chat's work files, one file's saved versions, one version's text."""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import pytest

from wsguard_world import World, call
from test_versions_guard import write_through_guard


@pytest.fixture
def world(tmp_path: Path):
    w = World(tmp_path)
    yield w
    w.close()


def get(w: World, route: str, **query: str) -> tuple[int, dict]:
    url = f"{w.base}/api/memory/{route}?{urllib.parse.urlencode(query)}"
    try:
        with urllib.request.urlopen(url) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def test_the_list_the_versions_and_a_version(world: World):
    work = world.dirs.chat("a1") / "work"
    for n in (1, 2, 3):
        write_through_guard(world, "a1", work / "report.md", f"draft {n}", call_id=f"c{n}")
    write_through_guard(world, "a1", work / "sub" / "b.txt", "only once")
    code, listing = get(world, "files", conv="a1")
    rows = {r["path"]: r for r in listing["files"]}
    assert code == 200 and set(rows) == {"work/report.md", "work/sub/b.txt"} and rows["work/report.md"]["saved"] == 2 and rows["work/sub/b.txt"]["saved"] == 0
    assert ".versions" not in json.dumps(listing)
    code, one = get(world, "file", conv="a1", path="work/report.md")
    assert code == 200 and one["latest"] == 3 and [(v["number"], v["archived"]) for v in one["versions"]] == [(2, False), (1, False)]
    assert get(world, "version", conv="a1", path="work/report.md", n="1")[1]["text"] == "draft 1"
    assert get(world, "version", conv="a1", path="work/report.md", n="latest")[1]["text"] == "draft 3"


def test_a_deleted_file_still_shows_with_its_versions(world: World):
    work = world.dirs.chat("a1") / "work"
    write_through_guard(world, "a1", work / "gone.txt", "one")
    write_through_guard(world, "a1", work / "gone.txt", "two")
    (work / "gone.txt").unlink()
    row = next(r for r in get(world, "files", conv="a1")[1]["files"] if r["path"] == "work/gone.txt")
    assert row["present"] is False and row["saved"] == 1
    assert get(world, "version", conv="a1", path="work/gone.txt", n="1")[1]["text"] == "one"
    assert get(world, "version", conv="a1", path="work/gone.txt", n="latest")[0] == 404


@pytest.mark.parametrize("path", ["../rules.md", ".versions/x", "/etc/passwd", "a/../../b", ""])
def test_a_name_outside_the_work_files_is_refused(world: World, path: str):
    (world.dirs.chat("a1") / "work").mkdir(exist_ok=True)
    assert get(world, "file", conv="a1", path=path)[0] in (400, 404)
    assert get(world, "version", conv="a1", path=path, n="1")[0] in (400, 404)


def test_another_chats_files_are_not_reachable_and_a_bad_chat_id_is_refused(world: World):
    write_through_guard(world, "a1", world.dirs.chat("a1") / "work" / "mine.txt", "x")
    assert get(world, "files", conv="b1")[1]["files"] == []
    assert get(world, "file", conv="b1", path="work/mine.txt")[0] == 404
    assert get(world, "files", conv="../a1")[0] == 400


def test_a_link_in_work_is_not_listed_or_read(world: World, tmp_path: Path):
    work = world.dirs.chat("a1") / "work"
    work.mkdir(exist_ok=True)
    secret = tmp_path / "secret.txt"
    secret.write_text("s")
    (work / "peek.txt").symlink_to(secret)
    assert all(r["path"] != "work/peek.txt" for r in get(world, "files", conv="a1")[1]["files"])
    assert get(world, "version", conv="a1", path="work/peek.txt", n="latest")[0] == 404


def test_binary_and_long_files_say_so(world: World):
    work = world.dirs.chat("a1") / "work"
    work.mkdir(exist_ok=True)
    (work / "img.bin").write_bytes(b"\x89PNG\x00\x01\x02")
    (work / "long.txt").write_text("é" * 150_000)
    assert get(world, "version", conv="a1", path="work/img.bin", n="latest")[1]["binary"] is True
    long = get(world, "version", conv="a1", path="work/long.txt", n="latest")[1]
    assert long["cut"] is True and long["binary"] is False and long["text"].startswith("éé")


def test_an_old_chat_lists_its_root_files_but_not_its_notes(world: World):
    root = world.dirs.chat("ab1")
    (root / "data.csv").write_text("a,b")
    rows = get(world, "files", conv="ab1")[1]["files"]
    assert [r["path"] for r in rows] == ["data.csv"]
