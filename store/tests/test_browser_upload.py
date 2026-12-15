"""The fence in front of `browser_upload` (C-389): only a plain file inside the chat's work folder may be handed to a page. Temp folders and files made in the test."""

import json
import os
from pathlib import Path

import pytest

from chatstore import browser_upload
from chatstore.chatdirs import ChatDirs

CONV = "chat-one"


@pytest.fixture
def dirs(tmp_path: Path) -> ChatDirs:
    return ChatDirs.at(tmp_path / "data")


@pytest.fixture
def work(dirs: ChatDirs) -> Path:
    folder = dirs.work(CONV)
    (folder / "report.pdf").write_bytes(b"%PDF-1.4 hello")
    (folder / "downloads").mkdir()
    (folder / "downloads" / "data.csv").write_text("a,b\n1,2\n")
    return folder


def refused(dirs: ChatDirs, file: object) -> str:
    reply = browser_upload.resolve(dirs, CONV, file)
    assert reply["ok"] is False, reply
    return str(reply["refused"])


def test_a_plain_file_in_the_work_folder_is_found_again_by_its_real_path_inode_and_size(dirs, work):
    reply = browser_upload.resolve(dirs, CONV, "report.pdf")
    assert reply["ok"] is True
    assert reply["path"] == str(Path(os.path.realpath(work)) / "report.pdf")
    assert reply["size"] == 14 and reply["name"] == "report.pdf" and reply["ino"] == (work / "report.pdf").stat().st_ino


def test_a_download_in_the_work_folder_and_the_folders_own_absolute_path_are_fine(dirs, work):
    assert browser_upload.resolve(dirs, CONV, "downloads/data.csv")["ok"] is True
    assert browser_upload.resolve(dirs, CONV, str(work / "report.pdf"))["ok"] is True
    assert browser_upload.resolve(dirs, CONV, str(Path(os.path.realpath(work)) / "report.pdf"))["ok"] is True


@pytest.mark.parametrize("file", ["../secret.txt", "downloads/../../x", "/etc/hosts", "/Users/someone/.ssh/id_ed25519", "", "   ", "a\0b", 7, None, "x" * 600])
def test_a_path_that_climbs_or_leaves_the_folder_or_is_no_path_is_refused(dirs, work, file):
    refused(dirs, file)


def test_a_link_to_a_file_outside_is_refused_and_so_is_a_link_to_a_file_inside(dirs, work, tmp_path):
    outside = tmp_path / "outside.txt"
    outside.write_text("secret")
    (work / "link.txt").symlink_to(outside)
    (work / "inside-link.pdf").symlink_to(work / "report.pdf")
    assert "link" in refused(dirs, "link.txt")
    assert "link" in refused(dirs, "inside-link.pdf")


def test_a_folder_that_is_a_link_is_refused(dirs, work, tmp_path):
    (tmp_path / "elsewhere").mkdir()
    (tmp_path / "elsewhere" / "p.txt").write_text("x")
    (work / "jump").symlink_to(tmp_path / "elsewhere")
    assert "link" in refused(dirs, "jump/p.txt")


def test_hidden_files_the_cache_and_the_apps_download_folder_are_refused(dirs, work):
    (work / "downloads" / ".sources.jsonl").write_text("{}")
    (work / "cache").mkdir()
    (work / "cache" / "x.bin").write_bytes(b"1")
    (work / "browser-downloads").mkdir()
    (work / "browser-downloads" / "y.bin").write_bytes(b"1")
    for file in ("downloads/.sources.jsonl", "cache/x.bin", "browser-downloads/y.bin"):
        refused(dirs, file)


def test_a_file_with_a_second_hard_link_is_refused(dirs, work):
    os.link(work / "report.pdf", work / "second-name.pdf")
    assert "another name" in refused(dirs, "report.pdf")


def test_a_missing_file_and_a_folder_are_refused(dirs, work):
    refused(dirs, "nothing.pdf")
    refused(dirs, "downloads")


def test_a_file_over_the_size_cap_is_refused(dirs, work, monkeypatch):
    monkeypatch.setattr(browser_upload, "MAX_BYTES", 10)
    assert "too big" in refused(dirs, "report.pdf")


def test_a_chat_that_works_in_its_own_folder_cannot_send_its_own_record(dirs):
    folder = dirs.chat(CONV)
    folder.mkdir(parents=True)
    (folder / "CHAT.md").write_text("record")
    (folder / "notebook").mkdir()
    (folder / "notebook" / "n.md").write_text("n")
    (folder / "made.txt").write_text("made by the model")
    assert dirs.work(CONV) == folder  # the legacy layout: nothing moves under a chat in use
    refused(dirs, "CHAT.md")
    refused(dirs, "notebook/n.md")
    assert browser_upload.resolve(dirs, CONV, "made.txt")["ok"] is True


def test_the_route_needs_a_chat_and_json(dirs, work):
    assert browser_upload.post(None, CONV, b"{}")[0] == 404
    assert browser_upload.post(dirs, None, b"{}")[0] == 404
    assert browser_upload.post(dirs, CONV, b"not json")[0] == 400
    assert browser_upload.post(dirs, CONV, b"[1]")[0] == 400
    assert browser_upload.post(dirs, "../x", b"{}")[0] == 400
    status, body = browser_upload.post(dirs, CONV, json.dumps({"file": "report.pdf"}).encode())
    assert status == 200 and body["ok"] is True


def test_a_name_in_another_case_is_the_same_name_on_a_mac(dirs, work):
    for folder in ("cache", "browser-downloads"):
        (work / folder).mkdir()
        (work / folder / "a.bin").write_bytes(b"1")
    for file in ("CACHE/a.bin", "Cache/a.bin", "BROWSER-DOWNLOADS/a.bin", "Browser-Downloads/a.bin"):
        refused(dirs, file)


def test_the_chats_own_record_is_refused_in_any_case_when_it_works_in_its_own_folder(dirs):
    folder = dirs.chat(CONV)
    folder.mkdir(parents=True)
    (folder / "notebook").mkdir()
    (folder / "notebook" / "n.md").write_text("n")
    (folder / "made.txt").write_text("made")
    for file in ("Notebook/n.md", "NOTEBOOK/n.md", "chat.md", "RULES.MD"):
        refused(dirs, file)
