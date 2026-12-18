"""Slice S3, privacy (the most important part): nothing in any vector table can be traced to text FTS5 does not hold, a private chat is never embedded, and the list is honoured at once (C-445)."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from hybrid_index_fakes import drain, message, private_list, put_turn, world

from chatstore.notebook import PRIVATE_PREF

SECRET = "SECRET-MAIL-BODY-91"


def vector_owners(w) -> set[str]:
    msgs = {r[0] for r in w.store._db.execute("SELECT DISTINCT mid FROM msg_vecs")}
    return msgs


def test_a_private_tool_result_and_its_arguments_are_never_embedded(tmp_path: Path) -> None:
    w = world(tmp_path)
    calls = json.dumps([{"id": "c1", "function": {"name": "mail_read", "arguments": json.dumps({"query": "ARG-" + SECRET})}}])
    w.notebook.sync("c1", [
        {"id": "u1", "role": "user", "content": "what did the bank write", "timestamp": 1},
        {"id": "a1", "role": "assistant", "content": "", "toolCalls": calls, "timestamp": 2},
        {"id": "t1", "role": "tool", "content": SECRET, "toolCallId": "c1", "timestamp": 3},
        {"id": "a2", "role": "assistant", "content": "It says to call them.", "timestamp": 4},
    ])
    w.store.put("messages", [message("t1", "c1", SECRET, role="tool"), message("u1", "c1", "what did the bank write")])
    drain(w)
    assert SECRET not in " ".join(w.embedder.seen)  # the model was never even sent it
    texts = [r[0] for r in sqlite3.connect(w.notebook.index_file.path).execute("SELECT text FROM part_text")]
    assert texts and all(SECRET not in t for t in texts)
    assert vector_owners(w) == {"u1"}  # the tool row is not in docs_fts, so it was never queued


def test_a_page_embeds_the_persons_words_and_the_answers_only(tmp_path: Path) -> None:
    w = world(tmp_path)
    calls = json.dumps([{"id": "c1", "function": {"name": "sandbox_run", "arguments": "{\"command\": \"TOOL-ARG-77\"}"}}])
    w.notebook.sync("c1", [
        {"id": "u1", "role": "user", "content": "list the files", "timestamp": 1},
        {"id": "a1", "role": "assistant", "content": "Sure.", "reasoning": "THINKING-55 secret plan", "toolCalls": calls, "timestamp": 2},
        {"id": "t1", "role": "tool", "content": "TOOL-RESULT-88 file.txt", "toolCallId": "c1", "timestamp": 3},
        {"id": "a2", "role": "assistant", "content": "Two files.", "timestamp": 4},
    ])
    drain(w)
    assert w.embedder.seen == ["list the files Sure. Two files."]  # no thinking, no tool call, no tool result


def test_a_chat_on_the_private_list_is_never_embedded(tmp_path: Path) -> None:
    w = world(tmp_path)
    private_list(w, "priv")
    w.store.put("messages", [message("p1", "priv", "private words here"), message("o1", "open", "open words here")])
    put_turn(w, "priv", [("user", "private page words"), ("assistant", "private answer")])
    put_turn(w, "open", [("user", "open page words"), ("assistant", "open answer")])
    drain(w)
    assert all("private" not in t for t in w.embedder.seen)
    assert vector_owners(w) == {"o1"}
    db = sqlite3.connect(w.notebook.index_file.path)
    assert {r[0] for r in db.execute("SELECT DISTINCT conv FROM part_vecs")} == {"open"}
    assert db.execute("SELECT COUNT(*) FROM part_todo").fetchone()[0] == 0  # the private rows were taken off the queue, not left to loop


def test_a_private_chat_whose_message_is_already_queued_is_checked_by_the_worker_itself(tmp_path: Path) -> None:
    """The list changed while the row sat in the queue and the prefs hook never ran: the worker still refuses it."""
    w = world(tmp_path)
    w.store.put("messages", [message("p1", "priv", "private words here")])
    w.indexer._private = frozenset({"priv"})  # what the list holds, without going through refresh()
    drain(w)
    assert w.embedder.seen == [] and vector_owners(w) == set()


def test_adding_a_chat_to_the_private_list_deletes_its_vectors_and_removing_it_queues_it_again(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("p1", "priv", "private words here"), message("o1", "open", "open words here")])
    put_turn(w, "priv", [("user", "private page words"), ("assistant", "private answer")])
    drain(w)
    assert vector_owners(w) == {"p1", "o1"}
    private_list(w, "priv")  # the prefs change hook
    assert vector_owners(w) == {"o1"}
    db = sqlite3.connect(w.notebook.index_file.path)
    assert db.execute("SELECT COUNT(*) FROM part_vecs WHERE conv='priv'").fetchone()[0] == 0
    db.close()
    private_list(w)  # taken off the list again
    assert w.store._db.execute("SELECT mid FROM vec_todo").fetchall() == [("p1",)]
    drain(w)
    assert vector_owners(w) == {"p1", "o1"}
    db = sqlite3.connect(w.notebook.index_file.path)
    assert db.execute("SELECT COUNT(*) FROM part_vecs WHERE conv='priv'").fetchone()[0] == 1


def test_the_list_deletes_vectors_even_when_hybrid_search_is_off(tmp_path: Path) -> None:
    w = world(tmp_path)  # off: no pref, no worker
    w.store.put("messages", [message("p1", "priv", "private words here")])
    drain(w)
    assert vector_owners(w) == {"p1"}  # made earlier, while it was on
    private_list(w, "priv")
    assert vector_owners(w) == set() and w.made == [] and w.indexer._thread is None  # and no worker was started to do it


def test_a_start_with_a_chat_already_listed_removes_its_old_vectors(tmp_path: Path) -> None:
    w = world(tmp_path)
    w.store.put("messages", [message("p1", "priv", "private words here")])
    drain(w)
    from hybrid_index_fakes import Prefs

    from chatstore.hybrid_indexer import HybridIndexer
    from chatstore.hybrid_stamp import IndexStamp

    prefs = {PRIVATE_PREF: json.dumps(["priv"])}
    HybridIndexer(w.store, w.notebook.index_file, Prefs(prefs).snapshot, lambda: None, IndexStamp("m", "s"), env={})
    assert vector_owners(w) == set()


def test_unreadable_settings_never_take_a_chat_off_the_list(tmp_path: Path) -> None:
    w = world(tmp_path)
    private_list(w, "priv")
    w.prefs[PRIVATE_PREF] = "{not json"
    w.indexer.refresh()
    assert w.indexer.is_private("priv")  # fail closed
    w.prefs[PRIVATE_PREF] = json.dumps({"not": "a list"})
    w.indexer.refresh()
    assert w.indexer.is_private("priv")


def test_every_vector_traces_to_text_the_word_index_holds(tmp_path: Path) -> None:
    """The invariant, checked over a mixed workload: each message vector has an FTS5 row, and each page vector a page row with the same conv."""
    w = world(tmp_path)
    w.store.put("messages", [message("u1", "c1", "hello"), message("t1", "c1", "tool", role="tool"), message("s1", "c1", "synthetic", isSynthetic=True),
                             message("a1", "c1", "an answer", role="assistant"), message("p1", "priv", "private")])
    put_turn(w, "c1", [("user", "page words"), ("assistant", "page answer")])
    private_list(w, "priv")
    drain(w)
    w.store.delete("messages", ["a1"])
    held = {r[0] for r in w.store._db.execute("SELECT mid FROM docs_fts WHERE kind='message'")}
    assert vector_owners(w) <= held == {"u1", "p1"} and vector_owners(w) == {"u1"}
    db = sqlite3.connect(w.notebook.index_file.path)
    assert db.execute("SELECT COUNT(*) FROM part_vecs v LEFT JOIN part_rows r ON r.rid=v.rid AND r.conv=v.conv WHERE r.rid IS NULL").fetchone()[0] == 0
    assert db.execute("SELECT COUNT(*) FROM part_vecs v LEFT JOIN part_text t ON t.rid=v.rid WHERE t.rid IS NULL").fetchone()[0] == 0
