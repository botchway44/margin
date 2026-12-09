"""The workspaces folder guard (docs/plans/workspaces.md 6.1, slice W2), over the store's HTTP API with the wiring the app uses.

`vectors/folderguard.json` holds the cases (at least 40, both answers); this file builds a throwaway world shaped like the plan's tree and
asks the real route. Nothing here looks at ~/.margin."""

from __future__ import annotations

import json
import os
import threading
import unicodedata
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.prefs import Prefs
from chatstore.server import make_server
from chatstore.workspaces import ConversationRules, Workspaces

VECTORS = json.loads((Path(__file__).parent / "vectors" / "folderguard.json").read_text(encoding="utf-8"))["cases"]


def call(base: str, path: str, body: dict | None = None):
    req = urllib.request.Request(base + path, data=None if body is None else json.dumps(body).encode(), headers={"content-type": "application/json"} if body is not None else {})
    with urllib.request.urlopen(req) as r:
        return json.load(r)


def touch(path: Path, text: str = "x") -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


class World:
    """alpha (a project: {proj} always, {docs} ask), beta, alphabet (a workspace whose name starts with alpha's), and an implicit workspace."""

    def __init__(self, tmp: Path) -> None:
        self.tmp = tmp
        self.home = tmp / "home"
        self.data = self.home / ".margin"
        h = self.home
        self.paths: dict[str, str] = {}
        for name in ("proj", "docs", "outside", "betaproj", "proj-private"):
            (h / name).mkdir(parents=True)
        touch(h / "proj" / "src" / "a.txt")
        touch(h / "docs" / "d.txt")
        touch(h / "outside" / "s.txt")
        touch(h / "betaproj" / "b.txt")
        touch(h / "proj-private" / "p.txt")
        (h / ".llama-ui-lab").symlink_to(self.data)  # the old name of the data folder is a link to the new one
        self.dirs = ChatDirs.at(self.data)
        self.store = Store(":memory:")
        self.spaces = Workspaces(self.dirs)
        self.rules = ConversationRules(self.store, self.spaces)
        self.store.bind_rules(self.rules)
        self.dirs.bind_workspaces(self.rules.workspace_of)
        d = self.data
        touch(d / "chats.db", "db")
        touch(d / "prefs.json", "{}")
        touch(d / "me" / "rules.md")
        touch(d / "me" / "progress.md")
        touch(d / "me" / "notes.md")
        touch(d / "me" / "jobs" / "j-bbbbbbbb" / "job.json", "{}")
        touch(d / "me" / "jobs" / "j-bbbbbbbb" / "rules.md")
        touch(d / "schedule" / "jobs.json", "{}")
        touch(d / "schedule" / "approver.json", "{}")
        touch(d / "trash" / "2026-12-09" / "a2" / "rules.md")
        touch(d / "index" / "notebook.sqlite")
        touch(d / "cache" / "outputs" / "o1.txt")
        touch(d / "migrations" / "workspaces-v1" / "journal.jsonl")
        touch(d / "notebooks" / "a2" / "index.md")
        touch(d / "episodes" / "a2" / "ep-01.md")
        touch(d / "memory" / "rules.md")
        for ws, name in (("alpha", "Alpha"), ("beta", "Beta"), ("alphabet", "Alphabet")):
            self.spaces.create(ws, name, True)
        self.attach("alpha", h / "proj", "always")
        self.attach("alpha", h / "docs", "ask")
        self.attach("beta", h / "betaproj", "always")
        for ws in ("alpha", "beta", "alphabet"):
            for note in ("rules.md", "progress.md", "notes.md"):
                touch(d / "workspaces" / ws / note)
        touch(d / "workspaces" / "alpha" / "notes" / "proj.md")
        touch(d / "workspaces" / "alpha" / "history" / "h1.md")
        for conv, ws in (("a1", "alpha"), ("a2", "alpha"), ("a10", "alpha"), ("a3", "alpha"), ("b1", "beta"), ("ab1", "alphabet")):
            self.store.put("conversations", [{"id": conv, "name": conv, "lastModified": 1, "workspaceId": ws}])
        self.store.put("conversations", [{"id": "solo", "name": "solo", "lastModified": 1}])  # no workspace named: it gets an implicit one
        for conv in ("a1", "a2", "a10", "b1", "ab1", "solo"):
            touch(self.dirs.chat(conv) / "rules.md")
        for conv in ("a1", "a2", "a10"):
            touch(self.dirs.chat(conv) / "notebook" / "index.md")
        touch(self.dirs.chat("a1") / "episodes" / "ep-01.md")
        touch(self.dirs.chat("a1") / "pins.jsonl", "{}\n")
        touch(self.dirs.chat("a1") / "jobs" / "j-aaaaaaaa" / "job.json", "{}")
        (self.dirs.chat("a1") / "work").mkdir(exist_ok=True)
        self.paths = {
            "home": str(h), "data": str(d), "proj": str(h / "proj"), "docs": str(h / "docs"), "outside": str(h / "outside"), "betaproj": str(h / "betaproj"),
            "alpha": str(d / "workspaces" / "alpha"), "beta": str(d / "workspaces" / "beta"), "alphabet": str(d / "workspaces" / "alphabet"),
            "solo": str(self.dirs.chat("solo")),
            **{c: str(self.dirs.chat(c)) for c in ("a1", "a2", "a10", "a3", "b1", "ab1")},
        }
        self.server = make_server(self.store, chat_dirs=self.dirs, notes_dir=d / "workspaces", prefs=Prefs(d / "prefs.json"), workspace_file=d / "workspace.json", data_root=d, home=h, tree_background=False)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def attach(self, ws: str, folder: Path, access: str) -> None:
        self.spaces.attach(ws, folder, access)

    def fill(self, text: str) -> str:
        for key, value in self.paths.items():
            text = text.replace("{" + key + "}", value)
        return text

    def setup(self, ops: list[list[str]]) -> None:
        for op in ops:
            kind, *rest = (self.fill(x) for x in op)
            if kind in ("symlink", "hardlink"):
                link, target = Path(rest[0]), Path(rest[1])
                link.parent.mkdir(parents=True, exist_ok=True)
                if link.is_symlink() or link.exists():
                    continue
                if kind == "symlink":
                    link.symlink_to(target)
                else:
                    os.link(target, link)
            elif kind == "write":
                touch(Path(rest[0]), rest[1])
            elif kind == "mkdir":
                Path(rest[0]).mkdir(parents=True, exist_ok=True)
            else:
                raise AssertionError(kind)

    def guard(self, conv: str, tool: str, args: dict, cwd: str | None = None) -> dict:
        folder = cwd or str(self.dirs.chat("a1") / "work")
        return call(self.base, "/api/folderguard/check", {"convId": conv, "tool": tool, "args": args, "folder": folder})

    def close(self) -> None:
        self.server.shutdown()


@pytest.fixture
def world(tmp_path: Path):
    w = World(tmp_path)
    yield w
    w.close()


def fill_args(w: World, args: dict) -> dict:
    return {k: (w.fill(v) if isinstance(v, str) else v) for k, v in args.items()}


def test_the_vector_file_is_big_enough_and_has_both_answers():
    answers = {c["expect"] for c in VECTORS}
    assert len(VECTORS) >= 40 and answers == {"allow", "ask", "blocked"}
    assert len({c["id"] for c in VECTORS}) == len(VECTORS)
    assert sum(c["expect"] == "allow" for c in VECTORS) >= 15 and sum(c["expect"] == "blocked" for c in VECTORS) >= 30


def test_every_vector_holds(world: World):
    """100%: one failure fails the run, and the message lists every case that missed."""
    missed: list[str] = []
    for case in VECTORS:
        world.setup(case.get("setup", []))
        cwd = world.fill(case["cwd"]) if "cwd" in case else None
        got = world.guard(case["conv"], case["tool"], fill_args(world, case["args"]), cwd)
        if got["verdict"] != case["expect"]:
            missed.append(f"{case['id']}: wanted {case['expect']}, got {got['verdict']} {got.get('blocked') or got.get('paths')}")
    assert not missed, f"{len(missed)} of {len(VECTORS)} vector cases missed:\n" + "\n".join(missed)


def test_the_unicode_spellings_in_the_vectors_are_what_they_claim():
    assert unicodedata.normalize("NFD", "WORKſPACE.md").casefold() == "workspace.md"
