"""S1 (PLAN-live-store.md): the per-start page token also lives in a file, named ui-token in the data folder.

The store makes one `ui_token` per start (server.py `make_server`) and hands it to the page over the page token
route. The CLI needs the same token without a browser, so the store writes it to the file `ui-token` inside the data
folder (`<data_dir>`, uitokenfile.py): owner-only (0600) from the first byte, made atomically (temp file +
`os.replace`), replaced at every start, removed on a clean exit (server.py `main`), never logged. The model cannot
read it: the private-path block (folderguard.py, the store's side of the page's `blockedPrivatePaths`) refuses every
path inside the data folder that is not this chat's own, `ui-token` included. The data folder here is a stand-in (a
tmp folder of the same shape): the block is about being inside the data folder, not about its name.
"""

from __future__ import annotations

import http.client
import json
import os
import stat
import sys
import threading
from pathlib import Path

from chatstore import server as server_module
from chatstore import uitokenfile
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.folderguard import GuardRoots, check
from chatstore.google import GoogleAccounts
from chatstore.keychain import MemoryKeychain
from chatstore.prefs import Prefs
from chatstore.server import StoreHTTPServer, make_server

UI_ORIGIN = "http://app.local"
HOME = chr(0x7E) + chr(0x2F)  # the tilde prefix, spelled out so this file carries no home path of its own
ROUTE = chr(0x2F) + "api/ui-token"  # the page token route, spelled out the same way


def token_file(data: Path) -> Path:
    return data.joinpath("ui-token")


def mode_of(path: Path) -> int:
    return stat.S_IMODE(os.stat(path).st_mode)


# --- the file itself (uitokenfile.py) ------------------------------------------------------------------------------


def test_write_puts_the_current_token_in_an_owner_only_file(tmp_path: Path) -> None:
    got = uitokenfile.write(tmp_path, "tok-first")
    assert got == token_file(tmp_path)
    assert got.read_text(encoding="utf-8") == "tok-first"
    assert mode_of(got) == 0o600  # owner only from the first byte: no moment where group or other could read it
    assert [p.name for p in tmp_path.iterdir()] == ["ui-token"]  # nothing else left behind (no temp file)


def test_a_second_start_replaces_the_file(tmp_path: Path) -> None:
    uitokenfile.write(tmp_path, "tok-first")
    uitokenfile.write(tmp_path, "tok-second")  # a new start: the new token takes the old file place
    assert token_file(tmp_path).read_text(encoding="utf-8") == "tok-second"
    assert mode_of(token_file(tmp_path)) == 0o600
    assert [p.name for p in tmp_path.iterdir()] == ["ui-token"]


def test_remove_takes_the_file_away_and_tolerates_no_file(tmp_path: Path) -> None:
    uitokenfile.write(tmp_path, "tok")
    uitokenfile.remove(tmp_path)
    assert not token_file(tmp_path).exists()
    uitokenfile.remove(tmp_path)  # a second removal, or one for a start that never wrote one: fine


# --- the real start path (make_server writes what the page gets) ---------------------------------------------------


def start_server(data: Path, home: Path) -> StoreHTTPServer:
    dirs = ChatDirs.at(data)
    srv = make_server(
        Store(":memory:"),
        port=0,
        allowed_origins={UI_ORIGIN},
        chat_dirs=dirs,
        notes_dir=data.joinpath("workspaces"),
        prefs=Prefs(data.joinpath("prefs.json")),
        workspace_file=data.joinpath("workspace.json"),
        data_root=data,
        home=home,
        google=GoogleAccounts(MemoryKeychain()),
        tree_background=False,
    )
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def page_token(srv: StoreHTTPServer) -> str:
    conn = http.client.HTTPConnection("127.0.0.1", srv.server_port, timeout=10)
    conn.request("GET", ROUTE, headers={"Origin": UI_ORIGIN, "Sec-Fetch-Site": "same-origin"})
    reply = json.loads(conn.getresponse().read())
    conn.close()
    return reply["token"]


def fresh_folders(tmp_path: Path) -> tuple[Path, Path]:
    data, home = tmp_path.joinpath("store-data"), tmp_path.joinpath("home")
    data.joinpath("chats").mkdir(parents=True)
    data.joinpath("workspaces").mkdir()
    home.mkdir()
    return data, home


def test_a_start_writes_the_same_token_the_page_gets(tmp_path: Path) -> None:
    data, home = fresh_folders(tmp_path)
    srv = start_server(data, home)
    try:
        token = page_token(srv)
        assert token
        assert token_file(data).read_text(encoding="utf-8") == token
        assert mode_of(token_file(data)) == 0o600
    finally:
        srv.shutdown()


def test_the_next_start_replaces_the_token(tmp_path: Path) -> None:
    data, home = fresh_folders(tmp_path)
    first = start_server(data, home)
    try:
        token_one = page_token(first)
    finally:
        first.shutdown()
    second = start_server(data, home)
    try:
        token_two = page_token(second)
        assert token_one != token_two  # a new token at every start
        assert token_file(data).read_text(encoding="utf-8") == token_two
        assert mode_of(token_file(data)) == 0o600
    finally:
        second.shutdown()


# --- a clean exit takes the file away and the token is never logged ------------------------------------------------


def test_a_clean_exit_removes_the_file_and_never_logs_the_token(tmp_path: Path, monkeypatch, capsys) -> None:
    data, home = tmp_path.joinpath("store-data"), tmp_path.joinpath("home")
    data.mkdir(parents=True)
    home.mkdir()
    logs = tmp_path.joinpath("logs")
    monkeypatch.setenv("MARGIN_KEYCHAIN", "memory")  # never the real Keychain
    monkeypatch.setattr(server_module, "exit_on_signals", lambda: None)
    seen: dict[str, str] = {}

    def serve_once(self: StoreHTTPServer) -> None:
        seen["token"] = token_file(data).read_text(encoding="utf-8")  # the file is there while the store is up

    monkeypatch.setattr(StoreHTTPServer, "serve_forever", serve_once)
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "chatstore", "--port", "0",
            "--db", str(data.joinpath("chats.db")),
            "--no-schedule", "--no-sandbox", "--no-background-jobs", "--traces-url", "",
            "--log-dir", str(logs),
            "--chats-dir", str(data.joinpath("chats")), "--me-dir", str(data.joinpath("me")),
            "--notebook-dir", str(data.joinpath("notebooks")), "--episodes-dir", str(data.joinpath("episodes")),
            "--memory-dir", str(data.joinpath("memory")), "--prefs-file", str(data.joinpath("prefs.json")),
            "--workspace-file", str(data.joinpath("workspace.json")), "--summarizer-file", str(data.joinpath("summarizer.json")),
            "--notes-dir", str(data.joinpath("workspaces")), "--schedule-dir", str(data.joinpath("schedule")),
        ],
    )
    server_module.main()

    assert (data.joinpath("chats.db")).exists()  # the store really started
    assert seen["token"]  # the token file was written during the start
    assert not token_file(data).exists()  # the clean exit took it away
    out = capsys.readouterr()
    assert seen["token"] not in out.out + out.err  # the token is never logged


# --- the private-path block refuses the name -----------------------------------------------------------------------


def test_the_private_path_block_refuses_the_token_file(tmp_path: Path) -> None:
    home = tmp_path.joinpath("home")
    data = home.joinpath("store-data")
    proj = home.joinpath("proj")
    proj.mkdir(parents=True)
    data.mkdir()
    token_file(data).write_text("the-start-token", encoding="utf-8")
    os.chmod(token_file(data), 0o600)
    chat_one = data.joinpath("chats", "a1")
    chat_one.mkdir(parents=True)
    chat_one.joinpath("mine.txt").write_text("mine", encoding="utf-8")
    roots = GuardRoots(data_dir=data, allowed_private=[chat_one])

    def run(tool: str, args: dict[str, object], folder: Path = proj, granted: list[Path] | None = None) -> dict[str, object]:
        return check(tool, args, folder=folder, home=home, roots=roots, granted=granted or [])

    # reading, writing and searching inside the data folder are refused: the token file is in there, like chats.db
    assert run("read_file", {"path": str(token_file(data))})["verdict"] == "blocked"
    assert run("write_file", {"path": str(token_file(data)), "content": "x"})["verdict"] == "blocked"
    assert run("read_file", {"path": HOME + "store-data/ui-token"})["verdict"] == "blocked"
    assert run("grep_search", {"path": str(data), "pattern": "token"})["verdict"] == "blocked"
    # the shell is scanned for the same paths
    assert run("exec_shell_command", {"command": f"cat {token_file(data)}"})["verdict"] == "blocked"
    assert run("exec_shell_command", {"command": "cat " + HOME + "store-data/ui-token"})["verdict"] == "blocked"
    # even with the home folder opened, or a grant naming the data folder, the private file stays blocked
    assert run("read_file", {"path": str(token_file(data))}, folder=home)["verdict"] == "blocked"
    assert run("read_file", {"path": str(token_file(data))}, granted=[data])["verdict"] == "blocked"
    # the chat own files next door are not blocked: only the token (and the rest of the data folder) is private
    assert run("read_file", {"path": str(chat_one.joinpath("mine.txt"))})["verdict"] != "blocked"
