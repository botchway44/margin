"""Vector storage and exact cosine search (C-445 S1): hand-worked values, scope, deletion in the same transaction, and the OFF-by-default prefilter."""

from __future__ import annotations

import random
from array import array
from collections.abc import Sequence
from pathlib import Path

import pytest

from chatstore import hybrid_vectors
from chatstore.db import Store
from chatstore.fts_files import FileIndex
from chatstore.hybrid_config import prefilter_from_env
from chatstore.hybrid_text import pieces, text_sha
from chatstore.hybrid_vectors import (
    MESSAGES,
    PAGES,
    Prefilter,
    VectorIndex,
    load,
    normalise,
    sign_code,
)


def message(i: str, conv: str, text: str, ts: float) -> dict:
    return {"id": i, "convId": conv, "role": "user", "type": "text", "content": text, "timestamp": ts, "parent": None}


def messages_index(store: Store, prefilter: Prefilter | None = None) -> VectorIndex:
    return VectorIndex(lambda: store._db, store._lock, MESSAGES, prefilter)


def test_a_vector_round_trips_as_a_normalised_float_blob(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "chats.db"))
    index = messages_index(store)
    index.put("m1", "c1", 1.0, [(text_sha("a"), (3.0, 4.0))])
    blob, code = store._db.execute("SELECT vec, code FROM msg_vecs WHERE mid='m1'").fetchone()
    assert list(load(blob)) == pytest.approx([0.6, 0.8])  # L2-normalised
    assert len(blob) == 2 * 4  # array('f'): four bytes a number
    assert code == sign_code([0.6, 0.8]) == bytes([0b11])


def test_a_384_dimension_vector_takes_1536_bytes_and_a_48_byte_sign_code(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "chats.db"))
    messages_index(store).put("m1", "c1", 1.0, [("s", [1.0] * 384)])
    blob, code = store._db.execute("SELECT vec, code FROM msg_vecs").fetchone()
    assert (len(blob), len(code)) == (1536, 48)


def test_exact_cosine_against_hand_worked_values(tmp_path: Path) -> None:
    """query (1, 0): cosines 1.0, 0.8, 0.6, 0.0; a document scores its best piece."""
    store = Store(str(tmp_path / "chats.db"))
    index = messages_index(store)
    for key, vec in (("m1", (1.0, 0.0)), ("m2", (0.8, 0.6)), ("m3", (0.6, 0.8)), ("m4", (0.0, 1.0))):
        index.put(key, "c1", 1.0, [("s", vec)])
    index.put("m5", "c1", 1.0, [("s", (0.0, 1.0)), ("s2", (0.6, 0.8))])  # best piece 0.6, ties m3: the smaller key wins
    hits = index.search((2.0, 0.0), limit=10)  # an unnormalised query gives the same cosines
    assert [(h.key, round(h.score, 6)) for h in hits] == [("m1", 1.0), ("m2", 0.8), ("m3", 0.6), ("m5", 0.6), ("m4", 0.0)]
    assert len(index.search((1.0, 0.0), limit=2)) == 2


def test_scope_by_chat_and_by_time(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "chats.db"))
    index = messages_index(store)
    for key, conv, ts in (("a", "c1", 10.0), ("b", "c1", 20.0), ("c", "c2", 20.0)):
        index.put(key, conv, ts, [("s", (1.0, 0.0))])
    assert [h.key for h in index.search((1.0, 0.0), ["c1"])] == ["a", "b"]
    assert [h.key for h in index.search((1.0, 0.0), ["c1", "c2"], since=15.0)] == ["b", "c"]
    assert [h.key for h in index.search((1.0, 0.0), None, until=15.0)] == ["a"]
    assert index.search((1.0, 0.0), []) == []
    assert index.count(["c1"]) == 2


def test_put_replaces_and_forget_removes(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "chats.db"))
    index = messages_index(store)
    index.put("m1", "c1", 1.0, [("s1", (1.0, 0.0)), ("s2", (0.0, 1.0))])
    assert index.shas("m1") == ["s1", "s2"]
    index.put("m1", "c1", 1.0, [("s3", (1.0, 0.0))])
    assert index.shas("m1") == ["s3"]
    index.put("m2", "c2", 1.0, [("s", (1.0, 0.0))])
    index.forget_conv("c1")
    assert index.shas("m1") == [] and index.shas("m2") == ["s"]
    index.forget("m2")
    assert index.count() == 0


def count(store: Store) -> int:
    return store._db.execute("SELECT COUNT(*) FROM msg_vecs").fetchone()[0]


def test_deleting_a_message_removes_its_vectors_in_the_same_transaction(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "chats.db"))
    store.put("messages", [message("m1", "c1", "hello there", 1.0), message("m2", "c1", "other words", 2.0)])
    index = messages_index(store)
    index.put("m1", "c1", 1.0, [("s", (1.0, 0.0))])
    index.put("m2", "c1", 2.0, [("s", (0.0, 1.0))])
    store.delete("messages", ["m1"])
    assert index.shas("m1") == [] and index.shas("m2") == ["s"]
    assert store.delete_where("messages", "convId", "eq", "c1") == 1  # a whole chat's messages
    assert count(store) == 0


def test_the_vector_delete_rolls_back_with_the_message_delete(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "chats.db"))
    store.put("messages", [message("m1", "c1", "hello there", 1.0)])
    messages_index(store).put("m1", "c1", 1.0, [("s", (1.0, 0.0))])
    with pytest.raises(RuntimeError), store._lock, store._db:
        store._db.execute("DELETE FROM docs WHERE tbl='messages' AND id='m1'")
        raise RuntimeError("abort")
    assert count(store) == 1  # same transaction: neither the message nor its vector went


def test_deleting_a_chat_name_row_does_not_touch_message_vectors(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "chats.db"))
    store.put("conversations", [{"id": "c1", "name": "A chat", "lastModified": 1, "currNode": ""}])
    store.put("messages", [message("m1", "c1", "hello there", 1.0)])
    messages_index(store).put("m1", "c1", 1.0, [("s", (1.0, 0.0))])
    store.delete("conversations", ["c1"])
    assert count(store) == 1  # only a message's own delete removes its vectors (the chat's messages are deleted by the caller, as today)


def page_index(files: FileIndex, prefilter: Prefilter | None = None) -> VectorIndex:
    return VectorIndex(files._conn, files._lock, PAGES, prefilter)


def rid(files: FileIndex, conv: str, key: str) -> int:
    return files._conn().execute("SELECT rid FROM part_rows WHERE conv=? AND key=?", (conv, key)).fetchone()[0]


def test_clearing_a_page_removes_its_vectors_with_its_parts_row(tmp_path: Path) -> None:
    files = FileIndex(tmp_path / "notebook.sqlite")
    vectors = page_index(files)
    files.put("c1", "1", "my words", "answer")
    files.put("c1", "2", "more words", "answer")
    vectors.put(rid(files, "c1", "1"), "c1", None, [("s", (1.0, 0.0))])
    vectors.put(rid(files, "c1", "2"), "c1", None, [("s", (0.0, 1.0))])
    files.put("c1", "1", "my changed words", "answer")  # the page changed: its old vectors are gone, the other page's stay
    assert vectors.count() == 1
    files.rebuild("c1", {"1": ("a", "b")}, "stamp")  # a rebuild clears the whole chat's
    assert vectors.count() == 0


def test_a_rebuild_leaves_another_chats_page_vectors(tmp_path: Path) -> None:
    files = FileIndex(tmp_path / "notebook.sqlite")
    vectors = page_index(files)
    files.put("c1", "1", "a", "b")
    files.put("c2", "1", "a", "b")
    vectors.put(rid(files, "c1", "1"), "c1", None, [("s", (1.0, 0.0))])
    vectors.put(rid(files, "c2", "1"), "c2", None, [("s", (1.0, 0.0))])
    files.rebuild("c1", {}, "stamp")
    assert [h.key for h in vectors.search((1.0, 0.0))] == [rid(files, "c2", "1")]


def seeded(store: Store, prefilter: Prefilter | None, close: int = 5, total: int = 400) -> tuple[VectorIndex, array]:
    """`close` vectors are noisy copies of the query, the rest are random: the true top `close` are known."""
    rng = random.Random(445)
    query = [rng.gauss(0, 1) for _ in range(384)]
    index = messages_index(store, prefilter)
    for i in range(total):
        vec = [q + rng.gauss(0, 0.3) for q in query] if i < close else [rng.gauss(0, 1) for _ in range(384)]
        index.put(f"m{i:04d}", "c1", float(i), [("s", vec)])
    return index, array("f", query)


def test_the_prefilter_is_off_by_default_and_never_reads_the_sign_codes(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    assert prefilter_from_env({}) is None and prefilter_from_env({"MARGIN_SEARCH_PREFILTER": "0"}) is None
    assert prefilter_from_env({"MARGIN_SEARCH_PREFILTER": "1"}) == Prefilter(5000, 1000)
    store = Store(str(tmp_path / "chats.db"))
    index, query = seeded(store, None)
    monkeypatch.setattr(hybrid_vectors, "hamming", lambda a, b: pytest.fail("the prefilter ran while off"))
    assert len(index.search(query, limit=5)) == 5


def test_the_prefilter_when_on_finds_the_true_top_k_on_a_seeded_set(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "chats.db"))
    exact_index, query = seeded(store, None)
    exact = [h.key for h in exact_index.search(query, limit=5)]
    assert exact == sorted(exact) or len(set(exact)) == 5
    approx_index = messages_index(store, Prefilter(threshold=100, keep=50))  # 400 in scope > 100: the filter runs; 50 of 400 survive
    assert [h.key for h in approx_index.search(query, limit=5)] == exact
    assert set(exact) == {f"m{i:04d}" for i in range(5)}


def test_the_prefilter_does_not_run_below_its_threshold(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = Store(str(tmp_path / "chats.db"))
    index, query = seeded(store, Prefilter(threshold=5000, keep=10))
    monkeypatch.setattr(hybrid_vectors, "hamming", lambda a, b: pytest.fail("ran below the threshold"))
    assert len(index.search(query, limit=5)) == 5  # exact, though keep=10


def test_pieces_cut_at_spaces_and_stamp_changes_with_text() -> None:
    assert pieces("aaa bbb ccc", 7) == ["aaa bbb", "ccc"]
    assert pieces("x" * 20, 7) == ["x" * 7]
    assert pieces("   ") == []
    assert text_sha("a") != text_sha("b") and text_sha("a") == text_sha("a")


def test_normalise_of_a_zero_vector_is_zero_not_an_error() -> None:
    assert list(normalise([0.0, 0.0])) == [0.0, 0.0]


def test_non_finite_numbers_are_refused_on_put_and_in_a_query(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "chats.db"))
    index = messages_index(store)
    for bad in (float("nan"), float("inf"), float("-inf")):
        with pytest.raises(ValueError):
            index.put("m1", "c1", 1.0, [("s", (bad, 0.0))])
        with pytest.raises(ValueError):
            index.search((bad, 0.0))
    assert index.count() == 0


def test_a_vector_of_another_dimension_or_a_corrupt_blob_is_skipped_not_scored(tmp_path: Path) -> None:
    store = Store(str(tmp_path / "chats.db"))
    index = messages_index(store)
    index.put("two", "c1", 1.0, [("s", (1.0, 0.0))])
    index.put("three", "c1", 1.0, [("s", (1.0, 0.0, 0.0))])
    index.put("corrupt", "c1", 1.0, [("s", (1.0, 0.0))])
    store._db.execute("UPDATE msg_vecs SET vec=? WHERE mid='corrupt'", (b"abcde",))
    assert [h.key for h in index.search((1.0, 0.0))] == ["two"]  # 3-dim and corrupt rows are not scored


def test_scoring_happens_outside_the_lock(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """While one thread scores, the lock is free: another thread can take it (deterministic: probed from inside the scoring function)."""
    store = Store(str(tmp_path / "chats.db"))
    index = messages_index(store)
    for i in range(3):
        index.put(f"m{i}", "c1", 1.0, [("s", (1.0, 0.0))])
    free: list[bool] = []
    real = hybrid_vectors.dot

    def probe(a: Sequence[float], b: Sequence[float]) -> float:
        got = store._lock.acquire(blocking=False)
        free.append(got)
        if got:
            store._lock.release()
        return real(a, b)

    monkeypatch.setattr(hybrid_vectors, "dot", probe)
    index.search((1.0, 0.0))
    assert free == [True, True, True]


def test_equal_scores_break_the_benchmarks_way_for_messages(tmp_path: Path) -> None:
    """'ok' and 'thanks' have identical vectors. The benchmark orders equal cosines by (conv, timestamp, id), the order its reader sorts messages in."""
    store = Store(str(tmp_path / "chats.db"))
    index = messages_index(store)
    same = (1.0, 0.0)
    for key, conv, ts in (("m-a", "c1", 9.0), ("m-b", "c1", 5.0), ("m-z", "c0", 99.0), ("m-c", "c1", 5.0)):
        index.put(key, conv, ts, [("s", same)])
    assert [h.key for h in index.search(same)] == ["m-z", "m-b", "m-c", "m-a"]


def test_equal_scores_break_by_page_number_for_pages(tmp_path: Path) -> None:
    """Pages are tied by page NUMBER (stored in `ts`), not by row id: page 10 has the smaller rid here."""
    files = FileIndex(tmp_path / "notebook.sqlite")
    vectors = page_index(files)
    files.put("c1", "10", "a", "b")
    files.put("c1", "2", "a", "b")
    files.put("c1", "9", "a", "b")
    for key in ("10", "2", "9"):
        vectors.put(rid(files, "c1", key), "c1", float(key), [("s", (1.0, 0.0))])
    assert [h.key for h in vectors.search((1.0, 0.0))] == [rid(files, "c1", k) for k in ("2", "9", "10")]


def test_the_prefilter_threshold_is_a_strict_greater_than(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    store = Store(str(tmp_path / "chats.db"))
    index = messages_index(store, Prefilter(threshold=10, keep=5))
    ran: list[int] = []
    monkeypatch.setattr(hybrid_vectors, "hamming", lambda a, b: ran.append(1) or 0)
    for i in range(10):
        index.put(f"m{i}", "c1", float(i), [("s", (1.0, 0.0))])
    index.search((1.0, 0.0))
    assert ran == []  # exactly 10 in scope: not above the threshold
    index.put("m10", "c1", 10.0, [("s", (1.0, 0.0))])
    index.search((1.0, 0.0))
    assert ran != []  # 11 in scope: the filter runs
