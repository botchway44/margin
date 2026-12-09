"""The actions ledger (docs/plans/memory-v2.md section 4): built by code from the tool calls and results a compaction folds.
Messages here have the shape the chat really stores: an assistant message with `toolCalls` JSON text, a tool message with
`toolCallId`, and a long result clipped by digest.clip_with_ref (head, tail, `[full text: output_read id=...]`)."""

import json
import re
import threading
import urllib.request
from pathlib import Path

import pytest

from chatstore import digest
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.digest import OutputStore, clip_with_ref, output_read
from chatstore.episodes import save_episode
from chatstore.ledger import FRAME_MAX_CHARS, TAIL_LINES, build_ledger, format_line, tail_text
from chatstore.privacy import PRIVATE_MARK
from chatstore.server import make_server

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
PRIVATE = {"gmail_read", "mcp_vault"}


def private_tool(name: str) -> bool:
    return name in PRIVATE


def call(call_id: str, name: str, **arguments: object) -> dict:
    return {"id": call_id, "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}


def assistant(*calls: dict) -> dict:
    return {"role": "assistant", "content": "", "toolCalls": json.dumps(list(calls)), "id": "a-" + calls[0]["id"], "timestamp": 1765290123000}


def result(call_id: str, text: str) -> dict:
    return {"role": "tool", "content": text, "toolCallId": call_id, "id": "t-" + call_id}


@pytest.fixture
def outputs(tmp_path):
    store = OutputStore(tmp_path / "outputs")
    digest.configure(store)
    yield store
    digest.configure(None)


def one(messages: list[dict]) -> dict:
    entries = build_ledger(messages, private_tool)
    assert len(entries) == 1
    return entries[0]


def test_a_file_read_is_its_path_and_line_count():
    e = one([assistant(call("c1", "read_file", path="/work/app/orders.py")), result("c1", "a\nb\nc\nd\n")])
    assert e["tool"] == "read_file" and e["args"] == "/work/app/orders.py" and e["ok"] is True
    assert e["digest"] == "/work/app/orders.py, 4 lines" and e["msg"] == "t-c1" and e["n"] == 1


def test_a_failed_shell_command_keeps_the_exit_code_the_last_line_and_the_error_code():
    out = "running\nFAILED test_total\nexit code: 1\nE-4471 refund window closed\n"
    e = one([assistant(call("c1", "exec_shell_command", command="pytest tests/test_orders.py -q")), result("c1", out)])
    assert e["ok"] is False
    assert "pytest tests/test_orders.py -q" in e["digest"] and "exit 1" in e["digest"] and "E-4471 refund window closed" in e["digest"]
    assert "E-4471" in e["facts"] and len(e["facts"]) <= 5 and len(e["digest"]) <= 120


def test_an_error_result_is_a_failure_even_with_no_exit_code():
    e = one([assistant(call("c1", "web_fetch", url="https://example.com/x")), result("c1", "Error: HTTP 404 Not Found")])
    assert e["ok"] is False and "https://example.com/x" in e["digest"]


def test_a_write_is_its_path_and_size():
    e = one([assistant(call("c1", "write_file", path="notes.md", content="x" * 120)), result("c1", "ok")])
    assert e["digest"] == "notes.md, 120 bytes" and e["ok"] is True


def test_an_unknown_tool_uses_its_first_string_argument_and_the_first_120_characters():
    e = one([assistant(call("c1", "mystery", count=3, label="blue box")), result("c1", "z" * 500)])
    assert e["args"] == "blue box" and e["digest"] == "z" * 120


def test_args_are_cut_at_80_characters():
    e = one([assistant(call("c1", "exec_shell_command", command="echo " + "a" * 200)), result("c1", "ok")])
    assert len(e["args"]) <= 80


def test_a_long_clipped_result_keeps_its_pointer_and_facts_from_the_part_the_model_never_saw(outputs):
    body = "\n".join(f"line {i}" for i in range(3000)) + "\nthe code is E-4471 at https://example.com/deep\n" + "\n".join(f"more {i}" for i in range(500))
    clipped = clip_with_ref(body, 6000)
    ident = re.search(r"output_read id=(\S+?)\]", clipped).group(1)
    assert "E-4471" not in clipped  # it sits in the middle, cut out of what the chat holds
    e = one([assistant(call("c1", "web_fetch", url="https://example.com/long")), result("c1", clipped)])
    assert e["out"] == f"output_read id={ident}" and "E-4471" in e["facts"]


def test_a_private_tool_leaves_only_its_name_and_a_counter():
    e = build_ledger([assistant(call("c1", "gmail_read", id="secret-thread-77")), result("c1", "Dear Ama, the bank PIN is 4471.")], private_tool)[0]
    assert e["tool"] == "gmail_read" and e["private"] is True
    assert e["args"] == e["digest"] == e["out"] == "" and e["facts"] == []
    line = format_line(e)
    assert "secret-thread-77" not in line and "4471" not in line and "(kept private)" in line


def test_two_calls_in_one_message_each_get_their_own_result():
    calls = assistant(call("c1", "read_file", path="a.txt"), call("c2", "read_file", path="b.txt"))
    entries = build_ledger([calls, result("c2", "x\n"), result("c1", "y\nz\n")], private_tool)
    assert [(e["args"], e["digest"]) for e in entries] == [("a.txt", "a.txt, 2 lines"), ("b.txt", "b.txt, 1 lines")]
    assert [e["n"] for e in entries] == [1, 2]


def test_a_call_with_no_result_is_listed_as_not_answered():
    e = one([assistant(call("c1", "read_file", path="a.txt"))])
    assert e["ok"] is False and "no result" in e["digest"]


def test_numbering_can_continue_from_an_earlier_compaction():
    entries = build_ledger([assistant(call("c1", "read_file", path="a")), result("c1", "x")], private_tool, start=41)
    assert entries[0]["n"] == 41


def many(steps: int, plant_at: set[int]) -> list[dict]:
    messages: list[dict] = []
    for i in range(steps):
        cid = f"c{i}"
        text = f"{'done ' * 80}\nexit code: 0\nE-4471 refund window closed\n" if i in plant_at else f"{'output ' * 200}\nexit code: 0\nstep {i} fine\n"
        messages += [assistant(call(cid, "exec_shell_command", command=f"make step{i} " + "--flag " * 30)), result(cid, text)]
    return messages


def test_300_steps_give_a_tail_of_at_most_20_lines_within_the_frame_budget():
    entries = build_ledger(many(300, set()), private_tool)
    assert len(entries) == 300
    tail = tail_text(entries)
    assert 0 < len(tail.splitlines()) <= TAIL_LINES
    assert len(tail) <= FRAME_MAX_CHARS and FRAME_MAX_CHARS / 3.5 <= 2500
    assert tail.splitlines()[-1].startswith("300.")  # newest last; the oldest lines are the ones dropped


def test_a_planted_fact_is_in_the_tail_in_10_of_10_runs_whatever_the_writer_kept():
    for run in range(10):
        entries = build_ledger(many(40, {30 + run}), private_tool)  # somewhere in the last 10 steps (the tail holds about 12 to 14 long lines)
        summary_from_a_writer_that_drops_it = "The user ran some builds."
        assert "E-4471" not in summary_from_a_writer_that_drops_it
        assert "E-4471" in tail_text(entries), run


# ---------------------------------------------------------------- episodes: transcript, files, copies


def test_the_transcript_now_has_the_calls_with_arguments_cut_and_private_ones_masked(tmp_path: Path, outputs):
    messages = [
        assistant(call("c1", "exec_shell_command", command="echo " + "q" * 600)), result("c1", "ok"),
        assistant(call("c2", "gmail_read", id="secret-thread-77")), result("c2", "Dear Ama"),
    ]
    paths = save_episode(ChatDirs.at(tmp_path), CONV, 1, messages, "s", private_tool=private_tool)
    text = Path(paths["transcript"]).read_text()
    assert "## assistant: called exec_shell_command" in text and "echo qqq" in text and "q" * 400 not in text
    assert "## assistant: called gmail_read" in text and "secret-thread-77" not in text and PRIVATE_MARK in text
    assert "Dear Ama" not in text


def test_the_ledger_is_saved_beside_the_episode_and_numbering_goes_on(tmp_path: Path, outputs):
    first = save_episode(ChatDirs.at(tmp_path), CONV, 1, many(3, set()), "s", private_tool=private_tool)
    second = save_episode(ChatDirs.at(tmp_path), CONV, 2, many(2, {1}), "s", private_tool=private_tool)
    folder = tmp_path / "chats" / CONV / "episodes"
    rows = [json.loads(line) for line in (folder / "ledger-02.jsonl").read_text().splitlines()]
    assert [r["n"] for r in rows] == [4, 5] and (folder / "ledger-01.md").is_file() and (folder / "ledger-02.md").is_file()
    assert "E-4471" in second["ledger"] and "1." in first["ledger"]
    assert second["ledger"].splitlines()[-1].startswith("5.")  # the tail spans both compactions, newest last


def test_a_public_output_a_ledger_line_points_at_is_copied_and_survives_cleanup(tmp_path: Path, outputs):
    body = "\n".join(f"line {i}" for i in range(2000)) + "\nE-4471 deep\n"
    clipped = clip_with_ref(body, 6000)
    ident = re.search(r"output_read id=(\S+?)\]", clipped).group(1)
    save_episode(ChatDirs.at(tmp_path), CONV, 1, [assistant(call("c1", "web_fetch", url="https://example.com/a")), result("c1", clipped)], "s", private_tool=private_tool)
    assert (tmp_path / "chats" / CONV / "episodes" / "outputs" / f"{ident}.txt").read_text() == body
    for path in outputs.root.glob("*.txt"):
        path.unlink()  # the 7-day cleanup took the pool copy
    outputs.archive_globs = ChatDirs.at(tmp_path).output_globs()
    assert "E-4471 deep" in output_read(ident, len(body) - 40, 100)


def test_a_private_output_is_never_copied(tmp_path: Path, outputs):
    clipped = clip_with_ref("secret " * 5000, 6000, private=True)
    save_episode(ChatDirs.at(tmp_path), CONV, 1, [assistant(call("c1", "gmail_read", id="x")), result("c1", clipped)], "s", private_tool=private_tool)
    assert not (tmp_path / "chats" / CONV / "episodes" / "outputs").exists() or not any((tmp_path / "chats" / CONV / "episodes" / "outputs").iterdir())
    assert not any("secret secret" in p.read_text(errors="ignore") for p in (tmp_path / "chats" / CONV / "episodes").rglob("*") if p.is_file())


def test_an_output_over_200_kb_is_not_copied(tmp_path: Path, outputs):
    clipped = clip_with_ref("w" * 300_000, 6000)
    save_episode(ChatDirs.at(tmp_path), CONV, 1, [assistant(call("c1", "web_fetch", url="https://example.com/b")), result("c1", clipped)], "s", private_tool=private_tool)
    assert not (tmp_path / "chats" / CONV / "episodes" / "outputs").exists() or not any((tmp_path / "chats" / CONV / "episodes" / "outputs").iterdir())


def test_the_episode_route_answers_with_the_ledger(tmp_path: Path):
    digest.configure(OutputStore(tmp_path / "outputs"))
    server = make_server(Store(":memory:"), chat_dirs=ChatDirs.at(tmp_path))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        messages = [assistant(call("c1", "web_fetch", url="https://example.com/a")), result("c1", "Order page\nE-4471 refund window closed")]
        body = json.dumps({"convId": CONV, "index": 1, "messages": messages, "summary": "s"}).encode()
        req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/episodes", data=body, headers={"content-type": "application/json"})
        with urllib.request.urlopen(req) as r:
            reply = json.load(r)
        assert "E-4471" in reply["ledger"] and "web_fetch" in reply["ledger"]
    finally:
        server.shutdown()
        digest.configure(None)


# ---- the built-in file and shell tools are declared public (owner, 2026-12-09), connector tools stay private by default

def test_the_ledger_shows_a_file_read_with_args_and_digest_but_a_gmail_tool_by_name_only():
    from chatstore.privacy import is_private

    messages = [assistant(call("c1", "read_file", path="/work/app/orders.py")), result("c1", "a\nb\nc\nd\n"),
                assistant(call("c2", "gmail_read", id="secret-thread-77")), result("c2", "MAIL-BODY")]
    files, mail = build_ledger(messages, is_private)
    assert files["private"] is False and files["args"] == "/work/app/orders.py" and files["digest"] == "/work/app/orders.py, 4 lines"
    assert format_line(files).startswith("1. read_file") and "4 lines" in format_line(files)
    assert mail["private"] is True and mail["args"] == "" and mail["digest"] == ""
    assert format_line(mail) == "2. gmail_read (kept private)"
