"""A download the app browser made is moved into the chat's work/downloads folder (C-359, docs/plans/browser-downloads.md).

The names are the page's (untrusted), nothing is overwritten, links are never followed, each cap refuses with one plain sentence, the type is
read from the first bytes, and .xlsx / .docx get a capped text copy. Everything here is a temp folder and files made in the test (no real site).
"""

import json
import os
import stat
import zipfile
from pathlib import Path

import pytest

from chatstore import browser_files
from chatstore.browser_file_names import clean_name
from chatstore.chatdirs import ChatDirs

CONV = "chat-one"
MB = 1024 * 1024


@pytest.fixture
def dirs(tmp_path: Path) -> ChatDirs:
    return ChatDirs.at(tmp_path / "data")


def stage(dirs: ChatDirs, data: bytes, name: str = "abc123.part", sparse: int = 0) -> str:
    folder = dirs.cache / "downloads-in"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    path.write_bytes(data)
    if sparse:
        with path.open("r+b") as handle:
            handle.truncate(sparse)
    return name


def save(dirs: ChatDirs, data: bytes, name: str = "report.csv", conv: str | None = CONV, host: str = "docs.example.com", **kw):
    staged = stage(dirs, data, sparse=kw.pop("sparse", 0))
    kw.setdefault("quarantine", lambda _path: None)
    kw.setdefault("free_bytes", lambda _path: 50 * 1024 * MB)
    return browser_files.save(dirs, conv, staged=staged, name=name, host=host, **kw)


def downloads(dirs: ChatDirs, conv: str = CONV) -> Path:
    return dirs.work(conv) / "downloads"


# ---- names -------------------------------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("raw", "want"),
    [
        ("../../x", "x"),
        ("../../evil.sh", "evil.sh"),
        ("a/b\\c.txt", "c.txt"),
        (".bashrc", "bashrc"),
        ("...hidden.csv", "hidden.csv"),
        ("", "download"),
        ("..", "download"),
        ("   ", "download"),
        ("re‮port‭.csv", "report.csv"),  # direction characters
        ("a​b\u0000c\x07d.txt", "abcd.txt"),  # invisible and control characters
        ("a:b.csv", "ab.csv"),
        ("NUL\nname.csv", "NULname.csv"),
    ],
)
def test_names_are_cleaned(raw, want):
    assert clean_name(raw) == want


def test_a_long_name_is_clipped_to_120_but_keeps_its_ending():
    got = clean_name("x" * 400 + ".csv")
    assert len(got) <= 120 and got.endswith(".csv")


def test_a_name_with_nothing_left_is_download():
    assert clean_name("‮​") == "download"


# ---- where it lands, and never over something --------------------------------------------------------------

def test_a_download_lands_in_the_chats_work_downloads_folder(dirs):
    got = save(dirs, b"a,b\n1,2\n")
    assert got["ok"] is True
    assert got["path"] == "work/downloads/report.csv"
    saved = downloads(dirs) / "report.csv"
    assert saved.read_bytes() == b"a,b\n1,2\n"
    assert got["size"] == 8 and got["type"] == "csv" and got["host"] == "docs.example.com" and got["notOpened"] is False
    assert stat.S_IMODE(saved.stat().st_mode) == 0o600
    assert list((dirs.cache / "downloads-in").iterdir()) == []  # the staged .part is gone


def test_a_name_that_climbs_is_saved_inside_downloads(dirs, tmp_path):
    got = save(dirs, b"echo hi\n", name="../../evil.sh")
    assert got["path"] == "work/downloads/evil.sh"
    assert not (tmp_path / "evil.sh").exists() and not (dirs.work(CONV) / "evil.sh").exists()
    assert got["notOpened"] is True and got["type"] == "script"


def test_nothing_is_overwritten(dirs):
    names = [save(dirs, str(i).encode(), name="a.csv")["path"] for i in range(3)]
    assert names == ["work/downloads/a.csv", "work/downloads/a (2).csv", "work/downloads/a (3).csv"]
    assert (downloads(dirs) / "a.csv").read_bytes() == b"0"


def test_a_link_planted_at_the_downloads_folder_is_refused(dirs, tmp_path):
    target = tmp_path / "elsewhere"
    target.mkdir()
    work = dirs.work(CONV)
    (work / "downloads").symlink_to(target)
    got = save(dirs, b"x")
    assert got["ok"] is False and "not saved" in got["refused"]
    assert list(target.iterdir()) == []
    assert str(tmp_path) not in got["refused"]


def test_a_link_planted_at_the_name_is_never_written_through(dirs, tmp_path):
    victim = tmp_path / "victim.txt"
    victim.write_text("mine")
    folder = downloads(dirs)
    folder.mkdir(parents=True)
    (folder / "report.csv").symlink_to(victim)
    got = save(dirs, b"a,b\n")
    assert got["path"] == "work/downloads/report (2).csv"
    assert victim.read_text() == "mine"
    (folder / "gone.csv").symlink_to(tmp_path / "does-not-exist")  # a dangling link at the name too
    assert save(dirs, b"x,y\n", name="gone.csv")["path"] == "work/downloads/gone (2).csv"
    assert not (tmp_path / "does-not-exist").exists()


def test_a_staged_name_that_is_not_a_plain_name_is_refused(dirs, tmp_path):
    for bad in ("../x.part", "a/b.part", "", ".", "..", "x" * 200):
        with pytest.raises(browser_files.BadRequest):
            browser_files.save(dirs, CONV, staged=bad, name="a.csv", host="h.example.com")


def test_a_staged_link_is_refused(dirs, tmp_path):
    secret = tmp_path / "secret.txt"
    secret.write_text("private")
    folder = dirs.cache / "downloads-in"
    folder.mkdir(parents=True)
    (folder / "x.part").symlink_to(secret)
    with pytest.raises(browser_files.BadRequest):
        browser_files.save(dirs, CONV, staged="x.part", name="a.txt", host="h.example.com")
    assert not (downloads(dirs) / "a.txt").exists()


def test_a_download_with_no_chat_goes_to_the_app_folder_the_model_cannot_reach(dirs):
    got = save(dirs, b"a,b\n", conv=None)
    assert got["ok"] is True
    assert (dirs.root / "browser-downloads" / "report.csv").read_bytes() == b"a,b\n"
    assert "path" in got and not got["path"].startswith("work/")
    assert not any(dirs.chats.rglob("report.csv")) if dirs.chats.exists() else True


def test_a_bad_chat_id_is_refused(dirs):
    with pytest.raises(browser_files.BadRequest):
        save(dirs, b"x", conv="../x")


# ---- caps, each one plain sentence -------------------------------------------------------------------------

def test_a_file_over_100_mb_is_refused_and_the_staged_copy_removed(dirs):
    got = save(dirs, b"", sparse=101 * MB)
    assert got == {"ok": False, "refused": "not saved: over 100 MB"}
    assert not downloads(dirs).exists() or list(downloads(dirs).iterdir()) == []
    assert list((dirs.cache / "downloads-in").iterdir()) == []


def test_a_chat_that_holds_500_mb_refuses_the_next(dirs):
    folder = downloads(dirs)
    folder.mkdir(parents=True)
    for i in range(5):
        with (folder / f"big{i}.bin").open("wb") as h:
            h.truncate(99 * MB)
    got = save(dirs, b"", sparse=10 * MB)
    assert got["ok"] is False and got["refused"] == "not saved: this chat's downloads are over 500 MB"


def test_a_chat_with_200_files_refuses_the_next(dirs):
    folder = downloads(dirs)
    folder.mkdir(parents=True)
    for i in range(200):
        (folder / f"f{i}.txt").write_text("x")
    got = save(dirs, b"hello")
    assert got["ok"] is False and got["refused"] == "not saved: this chat already has 200 downloads"


def test_the_sources_file_and_text_copies_do_not_hide_a_full_folder(dirs):
    save(dirs, b"a,b\n")
    assert (downloads(dirs) / ".sources.jsonl").exists()


def test_two_gigabytes_of_disk_are_kept_free(dirs):
    got = save(dirs, b"hello", free_bytes=lambda _p: 2 * 1024 * MB + 3)
    assert got["ok"] is False and got["refused"] == "not saved: the disk is nearly full"
    assert save(dirs, b"hello", free_bytes=lambda _p: 2 * 1024 * MB + 5)["ok"] is True


def test_a_refusal_carries_no_path(dirs, tmp_path):
    for got in (save(dirs, b"", sparse=101 * MB), save(dirs, b"x", free_bytes=lambda _p: 0)):
        assert got["ok"] is False and "/" not in got["refused"] and str(tmp_path) not in got["refused"]


# ---- the type is read from the first bytes -----------------------------------------------------------------

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 20
PDF = b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"


def zip_bytes(members: dict[str, bytes], path: Path) -> bytes:
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in members.items():
            z.writestr(name, data)
    return path.read_bytes()


def test_a_csv_that_is_really_a_zip_is_a_zip(dirs, tmp_path):
    got = save(dirs, zip_bytes({"a.txt": b"hello"}, tmp_path / "z.zip"), name="data.csv")
    assert got["type"] == "zip" and got["notOpened"] is True


@pytest.mark.parametrize(
    ("data", "name", "type_", "not_opened"),
    [
        (PNG, "photo.txt", "png", False),
        (b"\xff\xd8\xff\xe0" + b"\x00" * 10, "p.dat", "jpeg", False),
        (b"GIF89a" + b"\x00" * 10, "p.gif", "gif", False),
        (PDF, "paper.pdf", "pdf", False),
        (b"MZ\x90\x00\x03" + b"\x00" * 30, "report.pdf", "app", True),  # a program that says it is a PDF
        (b"\xcf\xfa\xed\xfe" + b"\x00" * 30, "tool", "app", True),  # a Mac program
        (b"\x7fELF" + b"\x00" * 30, "tool", "app", True),
        (b"#!/bin/sh\necho hi\n", "x.txt", "script", True),
        (b"echo hi\n", "setup.command", "script", True),
        (b"\x00\x01\x02binary", "thing.bin", "binary", True),
        (b"xar!\x00\x1c" + b"\x00" * 30, "x.pkg", "installer", True),
        (b"\x00" * 600, "disk.dmg", "disk image", True),
        (b"hello world\n", "notes.txt", "txt", False),
        (b"a\tb\n1\t2\n", "t.tsv", "tsv", False),
        (b'{"a": 1}', "d.json", "json", False),
        (b"# title\n", "r.md", "md", False),
        (b"a,b\n1,2\n", "x", "text", False),
        (b"", "empty.csv", "empty", False),
    ],
)
def test_the_type_comes_from_the_bytes(dirs, data, name, type_, not_opened):
    got = save(dirs, data, name=name)
    assert (got["type"], got["notOpened"]) == (type_, not_opened), got


def test_the_content_type_is_recorded_but_never_trusted(dirs):
    got = save(dirs, b"MZ\x90\x00" + b"\x00" * 30, name="a.csv", content_type="text/csv")
    row = json.loads((downloads(dirs) / ".sources.jsonl").read_text().splitlines()[-1])
    assert got["type"] == "app" and row["contentType"] == "text/csv" and row["type"] == "app"


# ---- text copies of .xlsx and .docx ------------------------------------------------------------------------

XLSX = {
    "[Content_Types].xml": b"<Types/>",
    "xl/workbook.xml": b'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    "xl/sharedStrings.xml": b'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Region</t></si><si><t>Total</t></si><si><t>North, East</t></si></sst>',
    "xl/worksheets/sheet1.xml": b'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>41.5</v></c></row></sheetData></worksheet>',
    "xl/worksheets/sheet2.xml": b'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>hello</t></is></c></row></sheetData></worksheet>',
}
DOCX = {
    "[Content_Types].xml": b"<Types/>",
    "word/document.xml": b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>First line</w:t></w:r></w:p><w:p><w:r><w:t>Second</w:t></w:r><w:r><w:tab/><w:t>line</w:t></w:r></w:p></w:body></w:document>',
}


def test_an_xlsx_gets_a_text_copy_with_each_sheet_as_csv(dirs, tmp_path):
    got = save(dirs, zip_bytes(XLSX, tmp_path / "w.xlsx"), name="sales.xlsx")
    assert got["type"] == "xlsx" and got["notOpened"] is False
    assert got["textCopy"] == "work/downloads/sales.xlsx.txt"
    text = (downloads(dirs) / "sales.xlsx.txt").read_text()
    assert text.startswith("Text copy of sales.xlsx")
    assert "2 sheets" in text and 'Sheet "Sales": 2 rows, 2 columns' in text
    assert "Region,Total" in text and '"North, East",41.5' in text and "hello" in text


def test_a_docx_gets_a_text_copy(dirs, tmp_path):
    got = save(dirs, zip_bytes(DOCX, tmp_path / "w.docx"), name="memo.docx")
    assert got["type"] == "docx" and got["textCopy"] == "work/downloads/memo.docx.txt"
    text = (downloads(dirs) / "memo.docx.txt").read_text()
    assert "First line" in text and "Second\tline" in text


def test_a_zip_bomb_is_saved_but_gets_no_text_copy(dirs, tmp_path):
    bomb = dict(XLSX)
    bomb["xl/worksheets/sheet1.xml"] = b"<worksheet>" + b"0" * (60 * MB) + b"</worksheet>"  # 60 MB unpacked, a few KB packed
    data = zip_bytes(bomb, tmp_path / "bomb.xlsx")
    assert len(data) < 200_000
    got = save(dirs, data, name="bomb.xlsx")
    assert got["ok"] is True and got.get("textCopy") is None
    assert "50 MB" in got["note"] and not (downloads(dirs) / "bomb.xlsx.txt").exists()


def test_a_text_copy_stops_at_2_mb_and_20_sheets(dirs, tmp_path):
    many = dict(XLSX)
    sheets = "".join(f'<sheet name="S{i}" sheetId="{i}" r:id="rId{i}"/>' for i in range(1, 31))
    many["xl/workbook.xml"] = f'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>{sheets}</sheets></workbook>'.encode()
    rels = "".join(f'<Relationship Id="rId{i}" Target="worksheets/sheet1.xml"/>' for i in range(1, 31))
    many["xl/_rels/workbook.xml.rels"] = f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{rels}</Relationships>'.encode()
    got = save(dirs, zip_bytes(many, tmp_path / "m.xlsx"), name="many.xlsx")
    text = (downloads(dirs) / "many.xlsx.txt").read_text()
    assert text.count('Sheet "S') == 20 and "30 sheets" in text and "first 20" in text
    rows = "".join(f'<row r="{i}"><c r="A{i}" t="inlineStr"><is><t>{"x" * 90}</t></is></c></row>' for i in range(1, 30000))
    big = dict(XLSX)
    big["xl/worksheets/sheet1.xml"] = f'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{rows}</sheetData></worksheet>'.encode()
    save(dirs, zip_bytes(big, tmp_path / "b.xlsx"), name="big.xlsx")
    assert (downloads(dirs) / "big.xlsx.txt").stat().st_size <= 2 * MB + 400
    assert "cut off" in (downloads(dirs) / "big.xlsx.txt").read_text()
    assert got["ok"]


def test_an_xml_with_a_doctype_gets_no_text_copy(dirs, tmp_path):
    evil = dict(DOCX)
    evil["word/document.xml"] = b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&a;</w:t></w:r></w:p></w:body></w:document>'
    got = save(dirs, zip_bytes(evil, tmp_path / "e.docx"), name="evil.docx")
    assert got["ok"] is True and got.get("textCopy") is None and not (downloads(dirs) / "evil.docx.txt").exists()


# ---- the source row, the quarantine flag, the log ----------------------------------------------------------

def test_a_source_row_is_written_with_the_host_only(dirs):
    save(dirs, b"a,b\n", host="docs.example.com")
    rows = [json.loads(line) for line in (downloads(dirs) / ".sources.jsonl").read_text().splitlines()]
    assert rows[-1]["name"] == "report.csv" and rows[-1]["host"] == "docs.example.com" and rows[-1]["size"] == 4 and rows[-1]["type"] == "csv"
    assert rows[-1]["notOpened"] is False and isinstance(rows[-1]["at"], int)
    assert not any("http" in json.dumps(r) for r in rows)


def test_a_host_that_is_not_a_host_is_recorded_as_unknown(dirs):
    save(dirs, b"x", host="https://a.example.com/path?token=abc")
    row = json.loads((downloads(dirs) / ".sources.jsonl").read_text().splitlines()[-1])
    assert row["host"] == "unknown"


def test_the_quarantine_flag_is_asked_for_on_every_saved_file(dirs):
    seen: list[Path] = []
    save(dirs, b"a,b\n", quarantine=seen.append)
    assert [p.name for p in seen] == ["report.csv"]


def test_the_quarantine_flag_command_is_a_no_op_off_a_mac(monkeypatch, tmp_path):
    calls: list[list[str]] = []
    target = tmp_path / "f.txt"
    target.write_text("x")
    browser_files.quarantine_file(target, platform="linux", run=lambda cmd: calls.append(cmd))
    assert calls == []
    browser_files.quarantine_file(target, platform="darwin", run=lambda cmd: calls.append(cmd))
    assert len(calls) == 1 and calls[0][0].endswith("xattr") and "com.apple.quarantine" in calls[0] and str(target) in calls[0]
    assert calls[0][calls[0].index("com.apple.quarantine") + 1].startswith("0081;")


def test_a_failed_quarantine_does_not_lose_the_file(dirs):
    def boom(_path):
        raise OSError("no xattr")

    got = save(dirs, b"a,b\n", quarantine=boom)
    assert got["ok"] is True and (downloads(dirs) / "report.csv").exists()


def test_the_listing_hides_the_sources_file(dirs):
    from chatstore import files_page

    save(dirs, b"a,b\n")
    (dirs.chat(CONV) / "CHAT.md").write_text("x")
    names = [row["path"] for row in files_page.files(dirs, CONV)["files"]]
    assert "work/downloads/report.csv" in names and not any(n.endswith(".sources.jsonl") for n in names)


def test_sources_of_reads_the_newest_rows_defensively(dirs):
    save(dirs, b"a,b\n")
    folder = downloads(dirs)
    with (folder / ".sources.jsonl").open("a") as h:
        h.write("not json\n[1,2]\n" + json.dumps({"name": 5, "host": ["x"]}) + "\n")
    found = browser_files.sources_of(folder)
    assert found["report.csv"]["host"] == "docs.example.com" and 5 not in found



# ---- review round: a link swapped in after the check must write nothing outside (R1) ----------------------

def _swap(folder: Path, outside: Path) -> None:
    """What the shell in the sandbox can do: move the real folder away and put a link to somewhere else at its name."""
    moved = folder.with_name(folder.name + "-moved")
    folder.rename(moved)
    folder.symlink_to(outside)


def test_downloads_swapped_for_a_link_after_the_check_writes_nothing_outside(dirs, tmp_path, monkeypatch):
    outside = tmp_path / "LaunchAgents"
    outside.mkdir()
    seen: list[str] = []

    def hook(label: str, path: Path) -> None:
        seen.append(label)
        if label == "downloads":
            _swap(path, outside)

    monkeypatch.setattr(browser_files, "_after_open", hook)
    got = save(dirs, b"a,b\n")
    assert "downloads" in seen
    assert list(outside.iterdir()) == []  # neither the file nor .sources.jsonl
    assert got["ok"] is True and (downloads(dirs).with_name("downloads-moved") / "report.csv").exists()


def test_work_swapped_for_a_link_after_the_check_writes_nothing_outside(dirs, tmp_path, monkeypatch):
    outside = tmp_path / "elsewhere"
    outside.mkdir()

    def hook(label: str, path: Path) -> None:
        if label == "work":
            _swap(path, outside)

    monkeypatch.setattr(browser_files, "_after_open", hook)
    save(dirs, b"a,b\n")
    assert list(outside.rglob("*")) == []


def test_the_text_copy_is_not_written_through_a_swapped_link(dirs, tmp_path, monkeypatch):
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    state = {"n": 0}

    def hook(label: str, path: Path) -> None:
        if label == "downloads":
            state["n"] += 1
            if state["n"] == 2:  # the second look is the text copy's
                _swap(path, outside)

    monkeypatch.setattr(browser_files, "_after_open", hook)
    save(dirs, zip_bytes(DOCX, tmp_path / "w.docx"), name="memo.docx")
    assert list(outside.rglob("*")) == []


def test_a_pdf_text_copy_is_not_written_through_a_swapped_link(dirs, tmp_path, monkeypatch):
    save(dirs, PDF, name="paper.pdf")
    outside = tmp_path / "elsewhere"
    outside.mkdir()

    def hook(label: str, path: Path) -> None:
        if label == "downloads":
            _swap(path, outside)

    monkeypatch.setattr(browser_files, "_after_open", hook)
    try:
        browser_files.save_text(dirs, CONV, name="paper.pdf", text="words")
    except browser_files.BadRequest:
        pass
    assert list(outside.rglob("*")) == []


def test_a_sources_file_that_is_a_second_link_to_something_is_not_appended_to(dirs, tmp_path):
    victim = tmp_path / "victim.txt"
    victim.write_text("mine")
    folder = downloads(dirs)
    folder.mkdir(parents=True)
    os.link(victim, folder / ".sources.jsonl")
    got = save(dirs, b"a,b\n")
    assert got["ok"] is True and victim.read_text() == "mine"


# ---- review round: a tiny spreadsheet cannot stall the store (R2, b, c) ---------------------------------------

def test_a_tiny_xlsx_with_many_far_cells_is_copied_fast_and_does_not_hold_the_lock(dirs, tmp_path):
    import time

    rows = "".join('<row><c r="XFD1"/></row>' for _ in range(20000))
    wide = dict(XLSX)
    wide["xl/worksheets/sheet1.xml"] = f'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{rows}</sheetData></worksheet>'.encode()
    data = zip_bytes(wide, tmp_path / "w.xlsx")
    assert len(data) < 5000
    began = time.monotonic()
    got = save(dirs, data, name="wide.xlsx")
    assert time.monotonic() - began < 5
    assert got["ok"] is True


def test_four_million_empty_shared_strings_do_not_use_a_gigabyte(dirs, tmp_path):
    import resource
    import time

    big = dict(XLSX)
    big["xl/sharedStrings.xml"] = b'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + b"<si/>" * 4_000_000 + b"</sst>"
    data = zip_bytes(big, tmp_path / "s.xlsx")
    before = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    began = time.monotonic()
    save(dirs, data, name="strings.xlsx")
    assert time.monotonic() - began < 15  # the 10 second limit of the text copy is the bound
    grown = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss - before  # bytes on a Mac, KB on Linux
    assert grown * (1 if os.uname().sysname == "Darwin" else 1024) < 300 * MB
    assert (downloads(dirs) / "strings.xlsx").exists()


def test_a_doctype_after_4096_bytes_is_still_refused(dirs, tmp_path):
    evil = dict(DOCX)
    evil["word/document.xml"] = b'<?xml version="1.0"?>' + b" " * 6000 + b'<!DOCTYPE x [<!ENTITY a "aaaa">]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&a;</w:t></w:r></w:p></w:body></w:document>'
    got = save(dirs, zip_bytes(evil, tmp_path / "e.docx"), name="late.docx")
    assert got["ok"] is True and got.get("textCopy") is None and not (downloads(dirs) / "late.docx.txt").exists()


def test_a_slow_text_copy_gives_up_at_the_time_limit(dirs, tmp_path, monkeypatch):
    from chatstore import browser_file_text

    monkeypatch.setattr(browser_file_text, "MAX_SECONDS", -1)
    got = save(dirs, zip_bytes(XLSX, tmp_path / "w.xlsx"), name="slow.xlsx")
    assert got["ok"] is True and got.get("textCopy") is None and "too long" in got["note"]


# ---- review round 2 ---------------------------------------------------------------------------------------------

def _within(seconds: float, call):
    """Run `call` in a thread and fail the test (rather than hang it) when it does not return in time."""
    import threading

    box: dict[str, object] = {}

    def run() -> None:
        try:
            box["value"] = call()
        except BaseException as error:  # noqa: BLE001 - reported to the test
            box["error"] = error

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    thread.join(seconds)
    assert not thread.is_alive(), "the call hung (a FIFO was opened for blocking)"
    if "error" in box:
        raise box["error"]  # type: ignore[misc]
    return box.get("value")


def test_a_fifo_at_the_sources_file_does_not_hang_a_save_or_anyone_else(dirs):
    folder = downloads(dirs)
    folder.mkdir(parents=True)
    os.mkfifo(folder / ".sources.jsonl")
    got = _within(10, lambda: save(dirs, b"a,b\n"))
    assert got["ok"] is True
    other = _within(10, lambda: save(dirs, b"x,y\n", conv="chat-two"))  # the lock is free: another chat is not held up
    assert other["ok"] is True
    assert _within(10, lambda: browser_files.listing(dirs, CONV)) == {"files": {}, "count": 1}


def test_a_fifo_at_the_sources_file_does_not_hang_a_pdf_text_copy(dirs):
    save(dirs, PDF, name="paper.pdf")
    (downloads(dirs) / ".sources.jsonl").unlink()
    os.mkfifo(downloads(dirs) / ".sources.jsonl")
    with pytest.raises(browser_files.BadRequest):
        _within(10, lambda: browser_files.save_text(dirs, CONV, name="paper.pdf", text="x"))


def test_a_fifo_swapped_in_at_the_saved_files_name_does_not_hang_the_text_copy(dirs, tmp_path, monkeypatch):
    def hook(label: str, path: Path) -> None:
        if label == "text":
            target = path.parent / path.name
            target.unlink()
            os.mkfifo(target)

    monkeypatch.setattr(browser_files, "_after_open", hook)
    got = _within(15, lambda: save(dirs, zip_bytes(DOCX, tmp_path / "w.docx"), name="memo.docx"))
    assert got["ok"] is True and got.get("textCopy") is None


def _patch(data: bytes, name: str, **fields: int) -> bytes:
    """Change header fields of one member in both its local and its central header: compress_type, flags, crc, size."""
    local = {"compress_type": (8, "<H"), "flags": (6, "<H"), "crc": (14, "<I"), "size": (22, "<I")}
    central = {"compress_type": (10, "<H"), "flags": (8, "<H"), "crc": (16, "<I"), "size": (24, "<I")}
    out = bytearray(data)
    import struct

    for signature, table in ((b"PK\x03\x04", local), (b"PK\x01\x02", central)):
        at = 0
        while (at := out.find(signature, at)) != -1:
            length = struct.unpack_from("<H", out, at + (26 if signature == b"PK\x03\x04" else 28))[0]
            start = at + (30 if signature == b"PK\x03\x04" else 46)
            if bytes(out[start : start + length]) == name.encode():
                for key, value in fields.items():
                    offset, fmt = table[key]
                    struct.pack_into(fmt, out, at + offset, value)
            at += 4
    return bytes(out)


@pytest.mark.parametrize("how", ["corrupt", "method99", "encrypted", "short"])
def test_a_crafted_docx_is_saved_and_answers_ok_with_no_text_copy(dirs, tmp_path, how):
    good = zip_bytes(DOCX, tmp_path / "w.docx")
    name = "word/document.xml"
    if how == "corrupt":
        at = good.find(b"PK\x03\x04", good.find(b"PK\x03\x04") + 4)  # the second member's local header
        crafted = bytearray(good)
        for i in range(at + 30 + len(name) + 2, at + 30 + len(name) + 14):
            crafted[i] ^= 0xFF
        data = bytes(crafted)
    elif how == "method99":
        data = _patch(good, name, compress_type=99)
    elif how == "encrypted":
        data = _patch(good, name, flags=1)
    else:
        data = _patch(good, name, size=3)
    got = _within(15, lambda: save(dirs, data, name="odd.docx"))
    assert got["ok"] is True and got.get("textCopy") is None and (downloads(dirs) / "odd.docx").exists()


def test_a_docx_with_two_parts_of_one_name_gets_no_text_copy(dirs, tmp_path):
    import warnings

    path = tmp_path / "dup.docx"
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        with zipfile.ZipFile(path, "w") as z:
            z.writestr("word/document.xml", DOCX["word/document.xml"])
            z.writestr("word/document.xml", DOCX["word/document.xml"])
    got = save(dirs, path.read_bytes(), name="dup.docx")
    assert got["ok"] is True and got.get("textCopy") is None


def test_a_utf16_part_with_a_doctype_is_refused(dirs, tmp_path):
    evil = dict(DOCX)
    evil["word/document.xml"] = '<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE x [<!ENTITY a "aaaa">]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&a;</w:t></w:r></w:p></w:body></w:document>'.encode("utf-16-le")
    got = save(dirs, zip_bytes(evil, tmp_path / "e.docx"), name="u16.docx")
    assert got["ok"] is True and got.get("textCopy") is None


def test_tiny_parts_that_nest_or_repeat_without_end_are_refused_fast(dirs, tmp_path):
    import time

    nested = dict(DOCX)
    nested["word/document.xml"] = b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + b"<w:sdt>" * 200_000 + b"</w:sdt>" * 200_000 + b"</w:body></w:document>"
    manycells = dict(XLSX)
    manycells["xl/worksheets/sheet1.xml"] = b'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row>' + b"<c/>" * 400_000 + b"</row></sheetData></worksheet>"
    nestedsi = dict(XLSX)
    nestedsi["xl/sharedStrings.xml"] = b'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + b"<si>" * 200_000 + b"</si>" * 200_000 + b"</sst>"
    manyt = dict(XLSX)
    manyt["xl/sharedStrings.xml"] = b'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si>' + b"<t>a</t>" * 300_000 + b"</si></sst>"
    for index, (parts, name) in enumerate(((nested, "n.docx"), (manycells, "c.xlsx"), (nestedsi, "s.xlsx"), (manyt, "t.xlsx"))):
        data = zip_bytes(parts, tmp_path / f"b{index}{name}")
        began = time.monotonic()
        got = _within(30, lambda: save(dirs, data, name=name))
        assert time.monotonic() - began < 8, name
        assert got["ok"] is True and got.get("textCopy") is None, name


def test_the_quarantine_flag_is_set_through_the_open_file(dirs):
    seen: list[int] = []
    got = browser_files.save(dirs, CONV, staged=stage(dirs, b"a,b\n"), name="report.csv", host="docs.example.com", free_bytes=lambda _p: 50 * 1024 * MB, quarantine_fd=seen.append)
    assert got["ok"] is True and len(seen) == 1 and isinstance(seen[0], int)


def test_a_link_in_the_middle_of_a_chat_folders_path_is_refused(dirs, tmp_path):
    outside = tmp_path / "outside"
    (outside / "chat-one").mkdir(parents=True)
    dirs.bind_workspaces(lambda conv: "alpha")
    space = dirs.root / "workspaces" / "alpha"
    space.mkdir(parents=True)
    (space / "chats").symlink_to(outside)  # a link at `chats` (the same as at `jobs` of a run chat)
    got = save(dirs, b"a,b\n")
    assert got["ok"] is False
    assert list(outside.rglob("*")) == [outside / "chat-one"]


# ---- review round 3 ---------------------------------------------------------------------------------------------

def _sheet(rows_xml: bytes, strings: bytes | None = None) -> dict[str, bytes]:
    parts = dict(XLSX)
    parts["xl/worksheets/sheet1.xml"] = b'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + rows_xml + b"</sheetData></worksheet>"
    if strings is not None:
        parts["xl/sharedStrings.xml"] = strings
    return parts


def test_a_cell_value_that_looks_like_a_digit_but_is_not_one_does_not_fail_the_save(dirs, tmp_path):
    for value in ("²".encode(), b"9" * 5000, b"-3", b"1e999"):
        data = zip_bytes(_sheet(b'<row><c r="A1" t="s"><v>' + value + b"</v></c></row>"), tmp_path / "v.xlsx")
        got = _within(20, lambda: save(dirs, data, name="v.xlsx"))
        assert got["ok"] is True, value


def test_a_cell_reference_of_a_million_letters_is_refused_fast(dirs, tmp_path):
    import time

    data = zip_bytes(_sheet(b'<row><c r="' + b"A" * 1_000_000 + b'1"/></row>'), tmp_path / "r.xlsx")
    began = time.monotonic()
    got = _within(30, lambda: save(dirs, data, name="r.xlsx"))
    assert time.monotonic() - began < 5
    assert got["ok"] is True and got.get("textCopy") is None


def test_random_damage_to_an_xlsx_or_a_docx_never_fails_the_save(dirs, tmp_path):
    import random

    rng = random.Random(7)
    originals = [(zip_bytes(XLSX, tmp_path / "a.xlsx"), "f.xlsx"), (zip_bytes(DOCX, tmp_path / "a.docx"), "f.docx")]
    for round_ in range(500):
        data, name = originals[round_ % 2]
        broken = bytearray(data)
        for _ in range(rng.randint(1, 6)):
            broken[rng.randrange(len(broken))] = rng.randrange(256)
        got = save(dirs, bytes(broken), name=name, conv=f"fuzz-{round_ // 50}")  # (a chat holds at most 200 downloads)
        assert got["ok"] is True, round_


def test_any_failure_of_the_text_copy_leaves_the_file_saved_and_the_answer_ok(dirs, tmp_path, monkeypatch):
    from chatstore import browser_file_text

    for boom in (ValueError("x"), RuntimeError("x"), KeyError("x"), OverflowError("x")):
        def raiser(*_a, _boom=boom, **_k):
            raise _boom

        monkeypatch.setattr(browser_file_text, "text_copy", raiser)
        got = save(dirs, zip_bytes(XLSX, tmp_path / "w.xlsx"), name="boom.xlsx")
        assert got["ok"] is True and got.get("textCopy") is None


def test_a_failing_quarantine_of_any_kind_does_not_fail_the_save(dirs):
    def odd(_fd):
        raise AttributeError("no fsetxattr")

    got = browser_files.save(dirs, CONV, staged=stage(dirs, b"a,b\n"), name="report.csv", host="docs.example.com", free_bytes=lambda _p: 50 * 1024 * MB, quarantine_fd=odd)
    assert got["ok"] is True and (downloads(dirs) / "report.csv").exists()


def test_rows_and_paragraphs_outside_their_usual_parent_are_not_all_kept_in_memory(dirs, tmp_path):
    import resource
    import time

    stray = dict(XLSX)
    stray["xl/worksheets/sheet1.xml"] = b'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + b"<row/>" * 3_000_000 + b"</worksheet>"
    before = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    began = time.monotonic()
    got = _within(40, lambda: save(dirs, zip_bytes(stray, tmp_path / "x.xlsx"), name="stray.xlsx"))
    assert got["ok"] is True and time.monotonic() - began < 20
    grown = (resource.getrusage(resource.RUSAGE_SELF).ru_maxrss - before) * (1 if os.uname().sysname == "Darwin" else 1024)
    assert grown < 250 * MB
