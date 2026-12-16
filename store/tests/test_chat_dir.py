"""GET /api/artifacts/dir (chat_dir.py): one folder of a chat, behind the same fence as opening a file. Real routes over throwaway folders, with the
hostile cases earlier Files reviews found (private names in other cases, links, hard links, FIFOs, races, long and deep paths) and the noise filter."""

import os
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

import pytest
from test_workspace_routes import A, App, B

from chatstore import artifacts, chat_dir

SECRET = "PRIVATE-RULES-TEXT"


@pytest.fixture
def app(tmp_path: Path):
    made = App(tmp_path)
    made.chat(A, "One")
    yield made
    made.server.shutdown()


def put(app: App, rel: str, text: str = "x", conv: str = A) -> Path:
    path = app.dirs.chat(conv) / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


def ls(app: App, path: str = "work", hidden: int = 0, conv: str = A, quote: bool = True):
    shown = urllib.parse.quote(path, safe="") if quote else path
    return app.get(f"/api/artifacts/dir?chat={conv}&path={shown}&hidden={hidden}")


def names(body: dict) -> list[str]:
    return [e["name"] for e in body["entries"]]


def test_a_folder_lists_folders_first_then_names_in_finder_order(app: App):
    put(app, "work/b.txt")
    put(app, "work/Apple.txt")
    put(app, "work/zdir/in.txt")
    put(app, "work/Adir/in.txt")
    status, body = ls(app)
    assert status == 200
    assert names(body) == ["Adir", "zdir", "Apple.txt", "b.txt", "f.txt"]
    first = body["entries"][0]
    assert first["kind"] == "dir" and first["rel"] == "work/Adir" and first["open"] == f"@chat/{A}/work/Adir"
    file = body["entries"][2]
    assert file["kind"] == "file" and file["type"] == "document" and file["size"] == 1 and file["open"] == f"@chat/{A}/work/Apple.txt"
    assert body["more"] == 0 and body["hiddenCount"] == 0 and body["path"] == "work"


def test_a_subfolder_lists_and_a_listed_file_opens(app: App):
    put(app, "work/charts/a.csv", "a,b")
    status, body = ls(app, "work/charts")
    assert status == 200 and names(body) == ["a.csv"] and body["entries"][0]["type"] == "data"
    path = urllib.parse.quote(body["entries"][0]["open"])
    with urllib.request.urlopen(f"{app.base}/api/artifacts/file?path={path}") as r:
        assert r.read() == b"a,b"


def test_the_root_hides_the_apps_own_names_in_any_case_and_work(app: App):
    for own in ("rules.md", "Rules.md", "RULES.MD", "CHAT.md", "chat.md", "pins.jsonl", "Pins.jsonl.tmp", "NoteBook/x.md", "Episodes/e.md", "jobs/j/job.json", ".versions/x", ".hidden"):
        put(app, own, SECRET)
    put(app, "old-note.txt")
    put(app, "olddir/x.txt")
    status, body = ls(app, "")
    assert status == 200 and names(body) == ["olddir", "old-note.txt"] and SECRET not in str(body)


def test_older_is_set_only_when_the_top_holds_files(app: App):
    assert ls(app)[1]["older"] is False
    put(app, "olddir/x.txt")
    assert ls(app)[1]["older"] is False  # a folder alone is not an "Earlier files" row
    put(app, "old.txt")
    assert ls(app)[1]["older"] is True
    put(app, "work/sub/x.txt")
    assert "older" not in ls(app, "work/sub")[1] and "older" not in ls(app, "")[1]


@pytest.mark.parametrize("path", [
    "work/../rules.md", "./CHAT.md", "../x", "..", "work/..", "a/../b", "/etc", "/", "work/./x", "work//x", "work/", "work/x/",
    "Rules.MD", "rules.md", "CHAT.md", "chat.md", "NoteBook", "NoteBook/x", "Pins.jsonl.tmp", "pins.x", "jobs", "episodes",
    unicodedata.normalize("NFD", "notebook"), ".versions", ".VERSIONS", "work/.versions", "work/.hidden", ".history", "x\x00y", "x\ny",
    "x" * 1100, "/".join(["d"] * 33), "y" * 256, "work\\..\\rules.md",
])
def test_hostile_names_are_refused_never_a_500(app: App, path: str):
    put(app, "rules.md", SECRET)
    for own in ("notebook/x.md", "NoteBook/x.md", "episodes/e.md", "jobs/j.json", "pins.x/f", "work/d/f"):  # private FOLDERS that really exist: only the fence keeps them out
        put(app, own, SECRET)
    status, body = ls(app, path)
    assert status in (400, 404) and SECRET not in str(body)


@pytest.mark.parametrize("raw", ["%2e%2e", "work/%2e%2e/rules.md", "%2e%2e%2frules.md", "work%00", "%252e%252e", "work%5c..%5crules.md", "work.", "work.."])
def test_encoded_and_trailing_variants_are_refused(app: App, raw: str):
    put(app, "rules.md", SECRET)
    status, body = ls(app, raw, quote=False)
    assert status in (400, 404) and SECRET not in str(body)


def test_a_deep_path_that_does_not_exist_is_a_404(app: App):
    status, _ = ls(app, "/".join(["d"] * 30))
    assert status == 404


def test_bad_chat_ids_are_a_400(app: App):
    for bad in ("..", "..%2F..%2Fetc", "a%2Fb", "x" * 200, ""):
        assert app.get(f"/api/artifacts/dir?chat={bad}&path=work")[0] == 400


def test_a_chat_with_no_folder_is_empty_at_the_top_and_a_404_below(app: App):
    other = "cccccccc-3333-4333-8333-333333333333"
    assert ls(app, "work", conv=other)[1]["entries"] == [] and ls(app, "", conv=other)[0] == 200
    assert ls(app, "work/x", conv=other)[0] == 404
    assert ls(app, "nope")[0] == 404  # a folder that is not there
    assert ls(app, "work/nope")[0] == 404


def test_a_chat_that_has_no_work_folder_yet_lists_nothing(app: App):
    (app.dirs.chat(A) / "work" / "f.txt").unlink()
    (app.dirs.chat(A) / "work").rmdir()
    status, body = ls(app)
    assert status == 200 and body["entries"] == []


def test_a_file_given_for_a_folder_is_refused(app: App):
    assert ls(app, "work/f.txt")[0] == 404


def test_links_are_skipped_and_never_followed(app: App, tmp_path: Path):
    secret = put(app, "rules.md", SECRET)
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "leak.txt").write_text(SECRET)
    work = app.dirs.chat(A) / "work"
    (work / "dirlink").symlink_to(outside)
    (work / "filelink").symlink_to(secret)
    (work / "real").mkdir()
    (work / "real" / "inner").symlink_to(secret)
    status, body = ls(app)
    assert status == 200 and names(body) == ["real", "f.txt"]
    assert ls(app, "work/dirlink")[0] == 404  # a linked folder is refused
    assert ls(app, "work/dirlink/..")[0] in (400, 404)
    assert names(ls(app, "work/real")[1]) == []
    assert SECRET not in str(ls(app, "work/real")[1])


def test_a_first_piece_that_is_a_link_to_a_folder_is_refused(app: App, tmp_path: Path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "leak.txt").write_text(SECRET)
    (app.dirs.chat(A) / "olddir").symlink_to(outside)
    (app.dirs.chat(A) / "slash").symlink_to("/")
    assert ls(app, "olddir")[0] == 404 and ls(app, "slash")[0] == 404
    assert names(ls(app, "")[1]) == []  # and neither is listed at the top


def test_a_linked_work_folder_and_a_linked_chat_folder_list_nothing(app: App, tmp_path: Path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "leak.txt").write_text(SECRET)
    work = app.dirs.chat(A) / "work"
    for child in work.iterdir():
        child.unlink()
    work.rmdir()
    work.symlink_to(outside)
    status, body = ls(app)
    assert status in (200, 404) and SECRET not in str(body) and "leak.txt" not in str(body)
    app.chat(B, "Two")
    (outside / "x").mkdir()
    chat = app.dirs.chat(B)
    import shutil
    shutil.rmtree(chat)
    chat.symlink_to(outside)
    status, body = ls(app, "work", conv=B)
    assert status in (200, 404) and "leak.txt" not in str(body)
    assert ls(app, "x", conv=B)[0] == 404


def test_a_hard_linked_file_is_skipped(app: App):
    secret = put(app, "work/real.txt", "x")
    os.link(secret, app.dirs.chat(A) / "work" / "twin.txt")
    assert "real.txt" not in names(ls(app)[1]) and "twin.txt" not in names(ls(app)[1])


def test_a_fifo_in_the_folder_does_not_hang_or_list(app: App):
    os.mkfifo(app.dirs.chat(A) / "work" / "pipe")
    status, body = ls(app)
    assert status == 200 and "pipe" not in names(body)


def test_unicode_names_in_both_forms_list_and_open(app: App):
    for form in ("NFC", "NFD"):
        put(app, f"work/{form}/{unicodedata.normalize(form, 'café')}.txt", form)
    for form in ("NFC", "NFD"):
        status, body = ls(app, f"work/{form}")
        assert status == 200 and len(body["entries"]) == 1
        path = urllib.parse.quote(body["entries"][0]["open"])
        with urllib.request.urlopen(f"{app.base}/api/artifacts/file?path={path}") as r:
            assert r.read() == form.encode()
        assert ls(app, body["entries"][0]["rel"].rsplit("/", 1)[0])[0] == 200


def test_600_entries_give_500_rows_and_the_honest_rest(app: App):
    for i in range(600):
        put(app, f"work/many/f{i:03}.txt")
    status, body = ls(app, "work/many")
    assert status == 200 and len(body["entries"]) == 500 and body["more"] == 100 and body["moreAtLeast"] is False
    assert names(body)[0] == "f000.txt" and names(body)[-1] == "f499.txt"


def test_noise_is_hidden_and_counted_and_hidden_1_shows_it(app: App):
    put(app, "work/report.md")
    put(app, "work/pylibs/x.dist-info/RECORD")
    put(app, "work/PyLibs2/keep.txt")  # not a noise name
    put(app, "work/__pycache__/m.pyc")
    put(app, "work/m.pyc")
    put(app, "work/node_modules/p/i.js")
    put(app, "work/pkg.egg-info/PKG-INFO")
    put(app, "work/real.dist-info.txt")  # a FILE ending like noise is a file
    put(app, "work/.secret")
    _status, body = ls(app)
    assert names(body) == ["PyLibs2", "f.txt", "real.dist-info.txt", "report.md"]
    assert body["hiddenCount"] == 5
    _status, body = ls(app, hidden=1)
    assert {"pylibs", "__pycache__", "node_modules", "pkg.egg-info", "m.pyc"} <= set(names(body)) and ".secret" not in names(body)
    assert body["hiddenCount"] == 0
    assert ls(app, "work/pylibs")[0] == 200  # a hidden folder still opens when asked for by name (hidden is display, not a fence)
    assert names(ls(app, "work/pylibs", hidden=0)[1]) == []  # ... and its own noise stays hidden


def test_hidden_1_never_shows_private_names(app: App):
    put(app, "rules.md", SECRET)
    put(app, "Rules.MD", SECRET)
    put(app, "old.txt")
    assert names(ls(app, "", hidden=1)[1]) == ["old.txt"]


def test_the_recent_scan_reaches_real_files_past_a_pylibs_flood(app: App, monkeypatch: pytest.MonkeyPatch):
    """The scan budget is counted before any filter would run, so noise must be pruned WHILE walking. The walk is made to visit pylibs before zreal."""
    real_walk = os.walk

    def sorted_walk(top, **kwargs):
        for current, dirs, files in real_walk(top, **kwargs):
            dirs.sort()
            yield current, dirs, files

    monkeypatch.setattr(os, "walk", sorted_walk)
    monkeypatch.setattr(artifacts, "MAX_SCAN", 50)
    for i in range(100):
        put(app, f"work/pylibs/pkg/m{i}.py", "p")
    for name in ("a.md", "b.md", "c.md"):
        put(app, f"work/zreal/{name}")
    _status, body = app.get(f"/api/artifacts?chat={A}")
    assert {f["rel"] for f in body["files"]} == {"work/zreal/a.md", "work/zreal/b.md", "work/zreal/c.md", "work/f.txt"}
    _status, shown = app.get(f"/api/artifacts?chat={A}&hidden=1")
    assert not {"work/zreal/a.md", "work/zreal/b.md", "work/zreal/c.md"} <= {f["rel"] for f in shown["files"]} and "work/pylibs/pkg/" in str(shown)  # hidden=1 shows the flood again


def test_recent_skips_pyc_and_the_project_group_and_sandbox_list_honour_the_filter(app: App):
    put(app, "work/__pycache__/m.pyc")
    put(app, "work/m.pyc")
    put(app, "work/x.dist-info/RECORD")
    assert {f["rel"] for f in app.get(f"/api/artifacts?chat={A}")[1]["files"]} == {"work/f.txt"}
    assert {"work/m.pyc", "work/__pycache__/m.pyc"} <= {f["rel"] for f in app.get(f"/api/artifacts?chat={A}&hidden=1")[1]["files"]}


def test_a_file_swapped_for_a_link_while_listing_leaks_nothing(app: App, monkeypatch: pytest.MonkeyPatch):
    secret = put(app, "rules.md", SECRET)
    victim = app.dirs.chat(A) / "work" / "swap.txt"
    victim.write_text("x")
    real = chat_dir._clean
    done: list[int] = []

    def swapping(name: str) -> bool:
        if not done:
            done.append(1)
            victim.unlink()
            victim.symlink_to(secret)
        return real(name)

    monkeypatch.setattr(chat_dir, "_clean", swapping)
    status, body = ls(app)
    assert status == 200 and SECRET not in str(body)


def test_a_folder_deleted_while_listing_is_never_a_500(app: App, monkeypatch: pytest.MonkeyPatch):
    import shutil
    put(app, "work/gone/a.txt")
    real = chat_dir._clean
    done: list[int] = []

    def deleting(name: str) -> bool:
        if not done:
            done.append(1)
            shutil.rmtree(app.dirs.chat(A) / "work" / "gone")
        return real(name)

    monkeypatch.setattr(chat_dir, "_clean", deleting)
    status, _ = ls(app, "work/gone")
    assert status in (200, 404)


def test_a_folder_swapped_for_a_link_between_two_calls_is_refused_on_the_second(app: App, tmp_path: Path):
    put(app, "work/d/a.txt")
    assert ls(app, "work/d")[0] == 200
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "leak.txt").write_text(SECRET)
    import shutil
    shutil.rmtree(app.dirs.chat(A) / "work" / "d")
    (app.dirs.chat(A) / "work" / "d").symlink_to(outside)
    status, body = ls(app, "work/d")
    assert status == 404 and SECRET not in str(body)


def test_the_sandbox_list_honours_hidden(app: App, tmp_path: Path):
    from chatstore import file_noise
    root = tmp_path / "sbwork"
    (root / "pylibs").mkdir(parents=True)
    (root / "pylibs" / "a.py").write_text("x")
    (root / "real.md").write_text("x")
    assert [r["path"] for r in artifacts.listing(root, None, file_noise.skip_for(False))] == ["real.md"]
    assert len(artifacts.listing(root, None, file_noise.skip_for(True))) == 2
