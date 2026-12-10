"""Seeds a THROWAWAY data folder (argv[1]) the way the store itself does for the 'Learn from my chats' job (memory v2 slice 7c): two chats with notes, then two consolidation
runs made by the store's own MeConsolidation with scripted writers (never a model, never the live store). Run A: the local writer adds one line and proposes two that contradict
me/progress.md and me/notes.md. Run B: an OUTSIDE writer (allowed by the saved choice) adds one more line. Prints {"runA": id, "runB": id} as JSON. Every sentence is invented."""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.me_consolidate import MeConsolidation
from chatstore.node_writer import NodeWriter
from chatstore.workspaces import ConversationRules, Workspaces

data = Path(sys.argv[1])
dirs = ChatDirs.at(data)
store = Store(str(data / "chats.db"))
rules = ConversationRules(store, Workspaces(dirs, data / "home"))
store.bind_rules(rules)
dirs.bind_workspaces(rules.workspace_of)
now_ms = int(time.time() * 1000)
CHATS = {"5c1e0b7a-aaaa-bbbb-cccc-0123456789ab": ("Spanish practice", "I want to speak Spanish regularly and hold a conversation by June.\n", "Maths level: comfortable to grade 6 and working on fractions.\n"),
         "6d2f1c8b-aaaa-bbbb-cccc-0123456789ab": ("Study plan", "I like worked examples first, then the rule, with cedis in the examples.\nI prefer long detailed answers with every step explained.\n", "")}
for conv, (name, notes, progress) in CHATS.items():
    store.put("conversations", [{"id": conv, "name": name, "lastModified": now_ms, "currNode": "m-1"}])
    folder = dirs.chat(conv)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "notes.md").write_text(notes, encoding="utf-8")
    if progress:
        (folder / "progress.md").write_text(progress, encoding="utf-8")


def reply(wanted: dict[str, tuple[str, str, str]]):
    def write(request: dict) -> dict:
        lines = []
        for chat in request["chats"]:
            for needle, (text, quote, key) in wanted.items():
                if needle in chat["notes"]:
                    lines.append({"chat": chat["id"], "text": text, "quote": quote, "key": key})
        return {"lines": lines}

    return write


def writer(name: str, answer):
    def write(messages: list[dict], instruction: str) -> str:
        return json.dumps(answer(json.loads(messages[0]["content"])))

    return NodeWriter(write, name, 100_000, lambda m, i, s: write(m, i))


class Providers:
    def current(self) -> dict:
        return {"provider": "claude", "model": "", "allowExternal": True}


def run(name: str, answer, providers) -> str:
    job = MeConsolidation(dirs, lambda cutoff: store.query("conversations", "lastModified", "gte", cutoff), lambda: True, lambda: writer(name, answer), providers, lambda c: True)
    outcome = job.run()
    assert outcome.record is not None, outcome
    return outcome.record["run"]


run_a = run("local-small", reply({"Spanish": ("Wants to speak Spanish regularly.", "I want to speak Spanish regularly", "spanish goal"),
                                  "Maths level": ("Maths level: comfortable to grade 6.", "Maths level: comfortable to grade 6", "maths level"),
                                  "long detailed": ("Prefers long detailed answers.", "I prefer long detailed answers with every step", "answers")}), None)
time.sleep(0.05)
run_b = run("claude", reply({"worked examples": ("Likes worked examples first.", "I like worked examples first, then the rule", "teaching style")}), Providers())
print(json.dumps({"runA": run_a, "runB": run_b}))
