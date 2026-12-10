"""Slice 7c (memory v2, C-216): the scheduled consolidation into me/notes.md. A scripted writer stands in for the model (no network, never :8123 or :8124), the data folder is a
throwaway one, every sentence is invented and every secret-shaped value is built at run time. The acceptance checks are named after the brief:

  1  the writer is shown ONLY the active chats' notes.md and progress.md (a notebook, episodes, rules, work files, pins full of other text are never opened: every open() is recorded)
  2  Undo puts the previous file back byte for byte
  3  a line that contradicts me/ is PROPOSED, never written
  4  the local writer unless another was chosen; an outside writer needs allowExternal read again at call time, its label is always kept, secrets and health lines are removed first
  5  one writer call per scope, never two workspaces in one call
  6  nothing runs while the chat model is busy
  7  every me/ write keeps the old content through the 7d versions code
"""

from __future__ import annotations

import builtins
import io
import json
import os
import threading
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest

from chatstore import ed25519
from chatstore.approval import approve_message
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.me_changes import TARGET, Changes
from chatstore.me_consolidate import INPUT_FILES, MeConsolidation, chat_allowed, parse_lines, read_plain
from chatstore.me_owner import owner_words, pin_texts
from chatstore.me_job import CONSOLIDATE_JOB_ID, CONSOLIDATE_KIND, RoutingRunner
from chatstore.node_writer import NodeWriter
from chatstore.schedule import JobBook, RunResult, Scheduler
from chatstore.server import make_server
from chatstore.versions import Versions
from chatstore.workspaces import ConversationRules, Workspaces

NOW = 1_800_000_000.0
DAY = 86400
SECRET = bytes.fromhex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")

A_GOAL = "I want to speak Spanish regularly and hold a real conversation by June."
A_LEVEL = "Maths level: comfortable to grade 6 and working on fractions."
B_STYLE = "I like worked examples first, then the rule, with cedis in the examples."
ALPHA_NOTE = "The alpha project ships its parser in January."
BETA_NOTE = "The beta project uses a different build tool every sprint."


def quote_of(text: str) -> str:
    return text


class World:
    def __init__(self, root: Path) -> None:
        self.home = root / "home"
        self.data = self.home / ".margin"
        self.dirs = ChatDirs.at(self.data)
        self.store = Store(":memory:")
        self.spaces = Workspaces(self.dirs, self.home)
        self.rules = ConversationRules(self.store, self.spaces)
        self.store.bind_rules(self.rules)
        self.dirs.bind_workspaces(self.rules.workspace_of)
        self.dirs.ensure_me()
        for name in ("alpha", "beta"):
            folder = self.home / f"{name}-app"
            folder.mkdir(parents=True)
            self.spaces.create(name, name.capitalize(), True, [str(folder)], access="always")

    def chat(self, conv: str, notes: str = "", progress: str = "", project: str | None = None, age_days: float = 1, said: bool = True, **extra: object) -> str:
        """`said`: the person typed what the notes hold (a user message with the same words), so a line from it is theirs; False: only the notes say it."""
        doc: dict[str, object] = {"id": conv, "name": conv, "lastModified": int((NOW - age_days * DAY) * 1000), **extra}
        if project:
            doc["workspaceId"] = project
        self.store.put("conversations", [doc])
        folder = self.dirs.chat(conv)
        folder.mkdir(parents=True, exist_ok=True)
        if notes:
            (folder / "notes.md").write_text(notes, encoding="utf-8")
        if progress:
            (folder / "progress.md").write_text(progress, encoding="utf-8")
        if said and (notes or progress):
            self.say(conv, notes + "\n" + progress)
        return conv

    def say(self, conv: str, text: str, role: str = "user") -> None:
        self.store.put("messages", [{"id": f"m{len(self.store.query('messages', 'convId', 'eq', conv)) + 1}-{conv}", "convId": conv, "role": role, "type": "text", "timestamp": 1, "parent": None, "content": text}])

    def owner(self, conv: str) -> list[str]:
        return owner_words(lambda c: self.store.query("messages", "convId", "eq", c), pin_texts(self.dirs))(conv)


    def plant_other(self, conv: str, marker: str) -> None:
        """Everything else a chat folder holds, each file carrying a marker the consolidation must never read."""
        folder = self.dirs.chat(conv)
        for rel in ("rules.md", "work/draft.md", "notebook/index.md", "notebook/log.md", "episodes/node-01.md", "episodes/episode-01.transcript.md", "pins.jsonl", "CHAT.md", "other.txt"):
            path = folder / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(f"{marker} {rel}\n", encoding="utf-8")

    def conversations(self, cutoff_ms: float) -> list[dict]:
        return self.store.query("conversations", "lastModified", "gte", cutoff_ms)

    def me(self, name: str, text: str | bytes) -> None:
        self.dirs.me.mkdir(parents=True, exist_ok=True)
        (self.dirs.me / name).write_bytes(text if isinstance(text, bytes) else text.encode("utf-8"))


class Writer:
    """A scripted writer: remembers every request, answers from `reply(request_json)`."""

    def __init__(self, reply: Callable[[dict], object] | None = None, name: str = "local-small") -> None:
        self.reply = reply or (lambda request: {"lines": []})
        self.requests: list[dict] = []
        self.name = name

    def node(self) -> NodeWriter:
        def write(messages: list[dict], instruction: str) -> str:
            request = json.loads(messages[0]["content"])
            self.requests.append(request)
            answer = self.reply(request)
            return answer if isinstance(answer, str) else json.dumps(answer)

        return NodeWriter(write, self.name, 100_000, lambda m, i, s: write(m, i))

    @property
    def text(self) -> str:
        return "\n".join(json.dumps(r) for r in self.requests)


def line(chat: str, text: str, quote: str, key: str) -> dict:
    return {"chat": chat, "text": text, "quote": quote, "key": key}


def pick(request: dict, *needles: str) -> dict[str, str]:
    """chat label -> its notes, for the chats whose notes hold a needle (so a test can quote what really is in the notes)."""
    return {c["id"]: c["notes"] for c in request["chats"] if any(n in c["notes"] for n in needles)}


def build(world: World, writer: Writer, idle: Callable[[], bool] = lambda: True, providers: object = None, ok: Callable[[str], bool] = lambda c: True, **kw: object) -> MeConsolidation:
    return MeConsolidation(world.dirs, world.conversations, idle, lambda: writer.node(), providers, ok, world.owner, clock=lambda: NOW, sleep=lambda s: None, **kw)  # type: ignore[arg-type]


@pytest.fixture
def world(tmp_path: Path) -> World:
    return World(tmp_path)


def spanish(request: dict) -> dict:
    found = pick(request, "Spanish")
    return {"lines": [line(label, "Wants to speak Spanish regularly.", "I want to speak Spanish regularly", "spanish goal") for label in found]}


# ---- 1: what is read -----------------------------------------------------------------------------------------------------------------------------------------------

class Opens:
    """Every file the code opens while it is installed (open, io.open and os.open): the proof of what was and was not read."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.paths: list[str] = []
        real_builtin, real_io, real_os = builtins.open, io.open, os.open

        def record(path: object) -> None:
            if isinstance(path, (str, bytes, os.PathLike)):
                self.paths.append(os.fsdecode(path))

        def b(path, *a, **k):  # noqa: ANN001, ANN002, ANN003
            record(path)
            return real_builtin(path, *a, **k)

        def i(path, *a, **k):  # noqa: ANN001, ANN002, ANN003
            record(path)
            return real_io(path, *a, **k)

        def o(path, *a, **k):  # noqa: ANN001, ANN002, ANN003
            record(path)
            return real_os(path, *a, **k)

        monkeypatch.setattr(builtins, "open", b)
        monkeypatch.setattr(io, "open", i)
        monkeypatch.setattr(os, "open", o)


def test_the_writer_is_shown_only_notes_and_progress_of_active_chats_and_nothing_else_is_opened(world: World, monkeypatch: pytest.MonkeyPatch):
    world.chat("c-a", notes=A_GOAL, progress=A_LEVEL)
    world.plant_other("c-a", "NOTEBOOK-FULL-OF-OTHER-TEXT-4471")
    world.chat("c-b", progress=B_STYLE)
    world.plant_other("c-b", "SECOND-CHATS-OTHER-TEXT-9921")
    world.chat("c-old", notes="An old chat that said OLD-CHAT-MARKER-2210 about nothing.", age_days=30)
    writer = Writer(spanish)
    opens = Opens(monkeypatch)
    outcome = build(world, writer).run()
    assert outcome.status == "ok" and outcome.record is not None and len(outcome.record["added"]) == 1
    seen = writer.text
    for wanted in ("Spanish regularly", "grade 6", "worked examples"):
        assert wanted in seen, wanted  # the right notes ARE read (a reader that reads nothing would pass the next lines)
    for other in ("NOTEBOOK-FULL-OF-OTHER-TEXT-4471", "SECOND-CHATS-OTHER-TEXT-9921", "OLD-CHAT-MARKER-2210"):
        assert other not in seen, other
    chat_folders = [str(world.dirs.chat(c)) for c in ("c-a", "c-b", "c-old")]
    inside = [p for p in opens.paths if any(p.startswith(f + "/") for f in chat_folders)]
    names = {Path(p).name for p in inside}
    assert names <= set(INPUT_FILES) | {"pins.jsonl", "pins.older.jsonl"}, names  # notes.md and progress.md go to the writer; the pins are opened only by code, to see what the person said themselves
    assert not any("old" in Path(p).parent.name for p in inside)  # the chat not used for 30 days was not opened at all
    for forbidden in ("notebook", "episodes", "work", "rules.md", "CHAT.md", "other.txt"):
        assert not any(forbidden in Path(p).relative_to(f).parts or Path(p).name == forbidden for p in inside for f in chat_folders if p.startswith(f + "/")), forbidden


def test_the_instrument_reports_a_positive(world: World, monkeypatch: pytest.MonkeyPatch):
    world.chat("c-a", notes=A_GOAL)
    world.plant_other("c-a", "PLANTED-0001")
    opens = Opens(monkeypatch)
    (world.dirs.chat("c-a") / "notebook" / "index.md").read_text()  # a read the code under test never makes
    assert any(p.endswith("notebook/index.md") for p in opens.paths)


def test_read_plain_opens_only_the_two_named_files_and_no_link(world: World, tmp_path: Path):
    world.chat("c-a", notes=A_GOAL)
    secret = tmp_path / "outside.md"
    secret.write_text("OUTSIDE-FILE-TEXT\n")
    (world.dirs.chat("c-a") / "progress.md").symlink_to(secret)
    assert read_plain(world.dirs, "c-a", "notes.md") == A_GOAL
    assert read_plain(world.dirs, "c-a", "progress.md") is None  # a link to a file outside the chat's folder reads as nothing
    with pytest.raises(ValueError):
        read_plain(world.dirs, "c-a", "rules.md")


@pytest.mark.parametrize("extra", [{"scheduledRun": {"job": "j-1"}}, {"taskId": "t-1"}])
def test_run_chats_and_task_chats_are_not_read(world: World, extra: dict):
    world.chat("c-run", notes=A_GOAL, **extra)
    writer = Writer(spanish)
    assert "Spanish" not in build(world, writer).run().answer and writer.requests == []


def test_private_chats_and_chats_with_the_switch_off_are_not_read_and_a_broken_list_reads_nothing(world: World):
    world.chat("c-open", notes=A_GOAL)
    world.chat("c-private", notes="I want to learn the cello as a private goal this year.")
    world.chat("c-off", notes="I want to learn chess as a switch off goal this year.")
    prefs = {"Margin.notebookPrivateChats": json.dumps(["c-private"]), "Margin.pinAutoOffChats": json.dumps(["c-off"])}
    writer = Writer(spanish)
    build(world, writer, ok=chat_allowed(lambda: prefs)).run()
    assert "Spanish" in writer.text and "cello" not in writer.text and "chess" not in writer.text
    broken = Writer(spanish)
    assert build(world, broken, ok=chat_allowed(lambda: {"Margin.notebookPrivateChats": "{not json"})).run().status == "ok" and broken.requests == []


def test_a_chat_made_private_while_the_run_waited_is_not_sent(world: World):
    world.chat("c-a", notes=A_GOAL)
    private: set[str] = set()
    state = {"calls": 0}

    def idle() -> bool:
        state["calls"] += 1
        if state["calls"] == 1:
            return False  # the model is busy once; while we wait the person makes the chat private
        private.add("c-a")
        return True

    writer = Writer(spanish)
    build(world, writer, idle=idle, ok=lambda c: c not in private).run()
    assert writer.requests == []


# ---- 5: one scope per call ------------------------------------------------------------------------------------------------------------------------------------

def test_every_scope_is_its_own_call_and_workspaces_are_never_mixed(world: World):
    world.chat("c-loose", notes=A_GOAL)
    world.chat("c-loose-2", progress=B_STYLE)
    world.chat("c-alpha", notes=ALPHA_NOTE + " I like short answers with a worked example.", project="alpha")
    world.chat("c-beta", notes=BETA_NOTE + " I prefer plain words over jargon in answers.", project="beta")
    writer = Writer()
    build(world, writer).run()
    assert len(writer.requests) == 3
    by_scope = {("alpha" if "alpha project" in json.dumps(r) else "beta" if "beta project" in json.dumps(r) else "me"): json.dumps(r) for r in writer.requests}
    assert set(by_scope) == {"alpha", "beta", "me"}
    assert "beta project" not in by_scope["alpha"] and "alpha project" not in by_scope["beta"]
    assert "alpha project" not in by_scope["me"] and "beta project" not in by_scope["me"] and "Spanish" in by_scope["me"] and "worked examples first" in by_scope["me"]
    assert "c-alpha" not in writer.text and "c-loose" not in writer.text  # no chat id, no file name goes to the writer


# ---- the writer's answer is data ------------------------------------------------------------------------------------------------------------------------------------

def test_a_line_whose_quote_is_not_in_the_notes_is_dropped_and_a_good_one_is_kept(world: World):
    world.chat("c-a", notes=A_GOAL, progress=A_LEVEL)

    def reply(request: dict) -> dict:
        return {"lines": [line("c1", "Wants to speak French fluently.", "I want to speak French fluently soon", "french goal"),
                          line("c1", "Wants to speak Spanish regularly.", "I want to speak Spanish regularly", "spanish goal"),
                          line("c9", "Wants to speak Spanish regularly.", "I want to speak Spanish regularly", "spanish goal two")]}

    outcome = build(world, Writer(reply)).run()
    assert [a["text"] for a in outcome.record["added"]] == ["Wants to speak Spanish regularly."]


@pytest.mark.parametrize("answer", ["not json", "[]", "{}", '{"lines": "x"}', '{"lines": [{"chat": "c1"}]}', '{"lines": [], "extra": 1}', '{"lines": [], "lines": []}'])
def test_junk_answers_write_nothing(world: World, answer: str):
    world.chat("c-a", notes=A_GOAL)
    outcome = build(world, Writer(lambda r: answer)).run()
    assert outcome.status == "ok" and outcome.record is None and not (world.dirs.me / TARGET).exists()


def test_a_fenced_answer_is_read():
    assert parse_lines('```json\n{"lines": []}\n```') == []


def test_a_line_that_turns_the_quote_around_or_looks_like_a_secret_is_dropped(world: World):
    token = "sk" + "-" + "a1b2c3d4e5f6g7h8i9j0"
    world.chat("c-a", notes=f"{A_GOAL}\nI never want long reports sent to my manager by email.\nThe deploy key is {token} for later.")

    def reply(request: dict) -> dict:
        return {"lines": [line("c1", "Wants long reports sent to the manager by email.", "I never want long reports sent to my manager by email", "report style"),
                          line("c1", f"The deploy key is {token}.", f"The deploy key is {token}", "deploy key")]}

    writer = Writer(reply)
    outcome = build(world, writer).run()
    assert outcome.record is None
    assert token not in writer.text  # a line that looks like a secret is not even sent


# ---- 3: contradiction ------------------------------------------------------------------------------------------------------------------------------------------------

def test_a_line_that_contradicts_me_is_proposed_not_written(world: World):
    world.me("progress.md", "Maths level: comfortable to grade 3 and working on counting.\n")
    world.me("notes.md", "- Prefers short answers.\n")
    before = (world.dirs.me / "notes.md").read_bytes()
    world.chat("c-a", progress=A_LEVEL)

    def reply(request: dict) -> dict:
        return {"lines": [line("c1", "Maths level: comfortable to grade 6.", "Maths level: comfortable to grade 6", "maths level")]}

    outcome = build(world, Writer(reply)).run()
    assert (world.dirs.me / "notes.md").read_bytes() == before  # nothing written
    assert (world.dirs.me / "progress.md").read_text().startswith("Maths level: comfortable to grade 3")  # nothing overwritten
    record = outcome.record
    assert record is not None and record["added"] == [] and len(record["proposals"]) == 1
    proposal = record["proposals"][0]
    assert proposal["status"] == "pending" and proposal["against"]["file"] == "progress.md" and "grade 3" in proposal["against"]["line"]
    assert "to decide" in outcome.answer
    assert Changes(world.dirs).pending() == [(record["run"], proposal)]
    with pytest.raises(Exception):
        Changes(world.dirs).undo(record["run"])  # a run that wrote nothing has nothing to undo


def test_a_line_already_in_me_is_skipped_and_two_lines_about_one_topic_keep_the_first(world: World):
    world.me("notes.md", "- Wants to speak Spanish regularly.\n")
    world.chat("c-a", notes=A_GOAL + "\nI like worked examples first, then the rule.\nI like quick quizzes to finish a lesson, always.")

    def reply(request: dict) -> dict:
        return {"lines": [line("c1", "Wants to speak Spanish regularly.", "I want to speak Spanish regularly", "spanish goal"),
                          line("c1", "Likes worked examples first.", "I like worked examples first, then the rule", "teaching style"),
                          line("c1", "Likes quick quizzes to finish.", "I like quick quizzes to finish a lesson", "teaching style")]}

    outcome = build(world, Writer(reply)).run()
    assert [a["text"] for a in outcome.record["added"]] == ["Likes worked examples first."] and outcome.record["proposals"] == []


def test_answering_a_proposal_use_writes_it_as_an_undoable_change_and_keep_is_never_offered_again(world: World):
    world.me("notes.md", "- Maths level: comfortable to grade 3.\n- Prefers short answers.\n")
    world.chat("c-a", progress=A_LEVEL)

    def reply(request: dict) -> dict:
        return {"lines": [line("c1", "Maths level: comfortable to grade 6.", "Maths level: comfortable to grade 6", "maths level")]}

    changes = Changes(world.dirs, clock=lambda: NOW)
    first = build(world, Writer(reply)).run().record
    assert first["proposals"][0]["against"]["file"] == "notes.md"
    before = (world.dirs.me / "notes.md").read_bytes()
    changes.resolve(first["run"], "p1", "keep")
    assert (world.dirs.me / "notes.md").read_bytes() == before
    again = build(world, Writer(reply)).run()
    assert again.record is None  # what the person kept is not offered again
    # a second world state: answer "use" on a fresh proposal
    other = Changes(world.dirs, clock=lambda: NOW + 5)
    world.chat("c-b", progress="Maths level: now comfortable to grade 7 after the new term.")
    third = build(world, Writer(lambda r: {"lines": [line(label, "Maths level: comfortable to grade 7.", "Maths level: now comfortable to grade 7", "maths level") for label in pick(r, "grade 7")]})).run().record
    assert third is not None and third["proposals"][0]["status"] == "pending"
    other.resolve(third["run"], "p1", "use")
    text = (world.dirs.me / "notes.md").read_text()
    assert "grade 7" in text and "grade 3" not in text and "short answers" in text  # the contradicted line (it was in notes.md) is replaced, the rest stays
    newest = other.runs()[0]
    assert newest["kind"] == "proposal" and newest["replaced"] and "grade 3" in newest["replaced"]
    other.undo(newest["run"])
    assert (world.dirs.me / "notes.md").read_bytes() == before  # Undo of an accepted proposal restores the file byte for byte


# ---- 2 and 7: Undo, byte for byte, and the old content is kept -------------------------------------------------------------------------------------------------------

ODD = "- Prefers short answers.\r\n- Café notes: no trailing newline here".encode()


def test_undo_restores_the_previous_file_byte_for_byte_and_the_old_content_is_kept_by_the_versions_code(world: World):
    world.me("notes.md", ODD)
    world.chat("c-a", notes=A_GOAL)
    outcome = build(world, Writer(spanish)).run()
    run = outcome.record["run"]
    after = (world.dirs.me / "notes.md").read_bytes()
    assert after != ODD and b"Spanish" in after
    assert Versions(world.dirs.me).read("notes.md", 1, 10_000)[0] == ODD  # 7d: the old content is a version of me/notes.md
    Changes(world.dirs).undo(run)
    assert (world.dirs.me / "notes.md").read_bytes() == ODD
    assert Changes(world.dirs).record(run)["undone"]
    with pytest.raises(Exception, match="already undone"):
        Changes(world.dirs).undo(run)


def test_undo_of_a_file_the_run_created_removes_it_again(world: World):
    world.chat("c-a", notes=A_GOAL)
    run = build(world, Writer(spanish)).run().record["run"]
    assert (world.dirs.me / "notes.md").exists()
    Changes(world.dirs).undo(run)
    assert not (world.dirs.me / "notes.md").exists()


def test_undo_refuses_to_lose_a_later_edit(world: World):
    world.me("notes.md", "- Prefers short answers.\n")
    world.chat("c-a", notes=A_GOAL)
    run = build(world, Writer(spanish)).run().record["run"]
    edited = (world.dirs.me / "notes.md").read_bytes() + b"- The person added this by hand.\n"
    (world.dirs.me / "notes.md").write_bytes(edited)
    with pytest.raises(Exception, match="changed after"):
        Changes(world.dirs).undo(run)
    assert (world.dirs.me / "notes.md").read_bytes() == edited and Changes(world.dirs).record(run)["undone"] is None


def test_undo_refuses_a_damaged_saved_copy(world: World):
    world.me("notes.md", "- Prefers short answers.\n")
    world.chat("c-a", notes=A_GOAL)
    run = build(world, Writer(spanish)).run().record["run"]
    (world.dirs.me_history() / "consolidate" / f"{run}.before").write_bytes(b"tampered")
    after = (world.dirs.me / "notes.md").read_bytes()
    with pytest.raises(Exception, match="damaged"):
        Changes(world.dirs).undo(run)
    assert (world.dirs.me / "notes.md").read_bytes() == after


def test_a_line_whose_run_was_undone_is_not_added_again(world: World):
    world.chat("c-a", notes=A_GOAL)
    first = build(world, Writer(spanish)).run().record
    Changes(world.dirs, lambda: NOW).undo(first["run"])
    again = build(world, Writer(spanish)).run()
    assert again.record is None and not (world.dirs.me / "notes.md").exists()


def test_a_write_that_cannot_keep_the_old_content_does_not_happen(world: World):
    world.me("notes.md", "x" * 200)
    world.chat("c-a", notes=A_GOAL)
    from chatstore import me_changes

    class Full(Versions):
        def capture(self, rel: str, tool_call: str = ""):  # noqa: ANN201
            from chatstore.versions import VersionError

            raise VersionError("the disk is full")

    original = me_changes.Versions
    me_changes.Versions = Full  # type: ignore[misc]
    try:
        outcome = build(world, Writer(spanish)).run()
    finally:
        me_changes.Versions = original  # type: ignore[misc]
    assert outcome.status == "error" and "disk is full" in outcome.error and (world.dirs.me / "notes.md").read_text() == "x" * 200


def test_old_records_are_tidied(world: World):
    world.me("notes.md", "- Prefers short answers.\n")
    changes = Changes(world.dirs, clock=lambda: NOW)
    from chatstore.limits import CONSOLIDATE_KEEP_RUNS

    for n in range(CONSOLIDATE_KEEP_RUNS + 5):
        changes.commit(lambda text, n=n: text + f"- line {n}\n", {"added": [], "proposals": []}, "run")
    folder = world.dirs.me_history() / "consolidate"
    assert len(list(folder.glob("*.json"))) == CONSOLIDATE_KEEP_RUNS and len(list(folder.glob("*.before"))) == CONSOLIDATE_KEEP_RUNS


# ---- 4: the writer ---------------------------------------------------------------------------------------------------------------------------------------------------

class FakeProviders:
    def __init__(self, provider: str, allow: bool) -> None:
        self.provider, self.allow = provider, allow

    def current(self) -> dict:
        return {"provider": self.provider, "model": "", "allowExternal": self.allow}


def test_the_local_writer_is_the_default_and_the_record_says_so(world: World):
    world.chat("c-a", notes=A_GOAL)
    record = build(world, Writer(spanish)).run().record
    assert record["writer"] == "local-small" and record["external"] is False and "small" in record["writerLabel"].lower()


def test_an_outside_writer_needs_allow_external_read_again_at_call_time(world: World):
    world.chat("c-a", notes=A_GOAL)
    refused = Writer(spanish, name="claude")
    outcome = build(world, refused, providers=FakeProviders("claude", False)).run()
    assert outcome.status == "error" and refused.requests == [] and "not allowed" in outcome.error
    other = Writer(spanish, name="claude")
    assert build(world, other, providers=FakeProviders("local-small", False)).run().status == "error" and other.requests == []  # chosen another: this writer is not the chosen one
    # allowed when the run starts, taken away while it waits for the model to be idle
    providers = FakeProviders("claude", True)
    state = {"n": 0}

    def idle() -> bool:
        state["n"] += 1
        if state["n"] == 2:
            providers.allow = False  # between the first check and the call
        return True

    late = Writer(spanish, name="claude")
    out = build(world, late, idle=idle, providers=providers).run()
    assert late.requests == [] and out.status == "error"


def test_an_outside_writer_is_labelled_and_never_sees_secrets_or_health_lines(world: World):
    token = "ghp" + "_" + "Z9y8X7w6V5u4T3s2R1q0"
    health = "I take medication for my diabetes every morning, so remind me of that."
    world.chat("c-a", notes=f"{A_GOAL}\n{health}\nMy api key is {token} for the course site.")
    outside = Writer(spanish, name="claude")
    record = build(world, outside, providers=FakeProviders("claude", True)).run().record
    assert record is not None and record["external"] is True and record["writer"] == "claude" and "Claude" in record["writerLabel"]
    assert "diabetes" not in outside.text and token not in outside.text and "Spanish" in outside.text
    local = Writer(spanish)
    build(world, local).run()
    assert "diabetes" not in local.text and token not in local.text  # health lines stay out of me/ for ANY writer; a secret-shaped line goes to nobody


# ---- 6: idle gate ----------------------------------------------------------------------------------------------------------------------------------------------------

def test_nothing_runs_while_the_chat_model_is_busy(world: World):
    world.chat("c-a", notes=A_GOAL)
    writer = Writer(spanish)
    clock = {"t": NOW}
    job = MeConsolidation(world.dirs, world.conversations, lambda: False, lambda: writer.node(), None, lambda c: True, clock=lambda: clock["t"],
                          sleep=lambda s: clock.__setitem__("t", clock["t"] + 100), wait_seconds=300)
    outcome = job.run()
    assert outcome.status == "busy" and writer.requests == [] and not (world.dirs.me / "notes.md").exists()
    assert job.run(lambda: True).status == "stopped"


def test_it_runs_once_the_model_is_free(world: World):
    world.chat("c-a", notes=A_GOAL)
    ticks = iter([False, False, True, True, True])
    writer = Writer(spanish)
    assert build(world, writer, idle=lambda: next(ticks)).run().status == "ok" and len(writer.requests) == 1


def test_no_model_or_a_failing_model_is_busy_not_a_failure(world: World):
    world.chat("c-a", notes=A_GOAL)
    gone = MeConsolidation(world.dirs, world.conversations, lambda: True, lambda: None, None, lambda c: True, clock=lambda: NOW)
    assert gone.run().status == "busy"

    def boom(request: dict) -> object:
        raise RuntimeError("model down")

    assert build(world, Writer(boom)).run().status == "busy"


# ---- the built-in job, the scheduler and the pages' routes ---------------------------------------------------------------------------------------------------------

def scheduler_for(tmp_path: Path, world: World, writer: Writer) -> Scheduler:
    agent_calls: list[dict] = []
    consolidation = build(world, writer)
    runner = RoutingRunner(lambda job, stop: agent_calls.append(job) or RunResult("ok", answer="agent"), consolidation)
    sched = Scheduler(JobBook(tmp_path / "schedule"), runner, clock=lambda: NOW)
    sched.approver.register(ed25519.public_key(SECRET).hex())
    sched.ensure_system_jobs()
    sched.agent_calls = agent_calls  # type: ignore[attr-defined]
    return sched


def approve(sched: Scheduler) -> None:
    job = sched.book.get(CONSOLIDATE_JOB_ID)
    sched.approve(CONSOLIDATE_JOB_ID, job["fingerprint"], ed25519.sign(SECRET, approve_message(CONSOLIDATE_JOB_ID, job["fingerprint"])).hex())


def test_the_built_in_job_exists_waits_for_approval_cannot_be_deleted_and_runs_the_consolidation_not_the_agent(tmp_path: Path, world: World):
    world.chat("c-a", notes=A_GOAL)
    sched = scheduler_for(tmp_path, world, Writer(spanish))
    job = sched.book.get(CONSOLIDATE_JOB_ID)
    assert job["system"] == CONSOLIDATE_KIND and job["approved"] is False and job["access"] == []
    sched.ensure_system_jobs()
    assert len([j for j in sched.book.list() if j["id"] == CONSOLIDATE_JOB_ID]) == 1  # made once
    from chatstore.schedule import JobError

    with pytest.raises(JobError, match="built in"):
        sched.delete(CONSOLIDATE_JOB_ID)
    with pytest.raises(JobError, match="approval"):
        sched.run_now(CONSOLIDATE_JOB_ID)
    approve(sched)
    sched.run_now(CONSOLIDATE_JOB_ID)
    for t in list(sched.threads):
        t.join(10)
    run = sched.book.runs(CONSOLIDATE_JOB_ID, 5)[0]
    assert run["status"] == "ok" and "Added 1 line" in run["answer"] and sched.agent_calls == []
    assert "Spanish" in (world.dirs.me / "notes.md").read_text()
    assert sched.catchup.read()["runAt"] is None  # the Catch-me-up book is not touched by this job


def test_a_rebuilt_jobs_file_keeps_the_built_in_kind():
    from chatstore.jobrecord import restorable

    record = {"id": CONSOLIDATE_JOB_ID, "name": "Learn from my chats", "prompt": "p", "schedule": "0 3 * * *", "created": 1.0, "access": [], "system": CONSOLIDATE_KIND}
    assert restorable(record, None, None, ((CONSOLIDATE_JOB_ID, CONSOLIDATE_KIND),), ("always",))["system"] == CONSOLIDATE_KIND
    assert "system" not in restorable({**record, "id": "j-00000000"}, None, None, ((CONSOLIDATE_JOB_ID, CONSOLIDATE_KIND),), ("always",))


@pytest.fixture
def served(tmp_path: Path, world: World) -> Iterator[tuple[str, Callable[..., tuple[int, dict]], Scheduler]]:
    sched = scheduler_for(tmp_path, world, Writer(spanish))
    server = make_server(world.store, 0, {"http://app.local"}, world.dirs, scheduler=sched, data_root=world.data, home=world.home, tree_background=False)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    token = json.load(urllib.request.urlopen(urllib.request.Request(base + "/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})))["token"]

    def call(path: str, body: dict | None = None, headers: dict | None = None) -> tuple[int, dict]:
        req = urllib.request.Request(base + path, data=json.dumps(body).encode() if body is not None else None,
                                     headers={"content-type": "application/json", **({"x-margin-ui": token} if body is not None else {}), **(headers or {})})
        try:
            with urllib.request.urlopen(req) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read() or b"{}")

    yield base, call, sched
    server.shutdown()


def test_the_routes_show_what_changed_and_undo_it(served, world: World):
    base, call, sched = served
    world.me("notes.md", ODD)
    world.chat("c-a", notes=A_GOAL)
    status, empty = call("/api/memory/learned")
    assert status == 200 and empty["runs"] == [] and empty["job"]["state"] == "waiting" and empty["job"]["id"] == CONSOLIDATE_JOB_ID
    approve(sched)
    sched.run_now(CONSOLIDATE_JOB_ID)
    for t in list(sched.threads):
        t.join(10)
    status, body = call("/api/memory/learned")
    assert body["job"]["state"] == "ready" and len(body["runs"]) == 1 and body["runs"][0]["wrote"] is True
    run = body["runs"][0]
    assert run["added"][0]["text"] == "Wants to speak Spanish regularly." and run["writerLabel"] and run["external"] is False
    assert call("/api/memory/learned-undo", {"run": run["run"]}, {"x-margin-ui": "wrong"})[0] == 403
    assert (world.dirs.me / "notes.md").read_bytes() != ODD
    status, undone = call("/api/memory/learned-undo", {"run": run["run"]})
    assert status == 200 and undone["undone"] and (world.dirs.me / "notes.md").read_bytes() == ODD
    assert call("/api/memory/learned-undo", {"run": run["run"]})[0] == 400
    assert call("/api/memory/learned-undo", {"run": "nope"})[0] == 404
    assert call("/api/memory/learned-answer", {"run": run["run"], "proposal": "p1", "answer": "use"})[0] == 404
    assert call("/api/memory/learned-answer", {"run": "../../x", "proposal": "p1", "answer": "use"})[0] == 404
