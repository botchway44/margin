import pytest
from chatstore.fts_files import FileIndex


def test_stamp_returns_none_for_unknown_conv(tmp_path):
    idx = FileIndex(tmp_path / "index.db")
    assert idx.stamp("no-such-conv") is None


def test_put_sets_stamp_and_replaces_row(tmp_path):
    idx = FileIndex(tmp_path / "index.db")
    idx.put("c1", "1", "hello", "world", stamp="2024-01-01T00:00:00Z")
    assert idx.stamp("c1") == "2024-01-01T00:00:00Z"

    # Putting the same (conv, key) again replaces, does not duplicate
    idx.put("c1", "1", "updated", "text", stamp="2024-01-02T00:00:00Z")
    assert idx.stamp("c1") == "2024-01-02T00:00:00Z"

    # Verify only one row exists for that (conv, key)
    db = idx._conn()
    rows = db.execute("SELECT COUNT(*) FROM part_rows WHERE conv=? AND key=?", ("c1", "1")).fetchone()
    assert rows[0] == 1


def test_put_without_stamp_does_not_set_stamp(tmp_path):
    idx = FileIndex(tmp_path / "index.db")
    idx.put("c2", "1", "mine", "other")
    assert idx.stamp("c2") is None


def test_rebuild_replaces_all_rows_and_sets_stamp(tmp_path):
    idx = FileIndex(tmp_path / "index.db")
    idx.put("c3", "1", "old-mine", "old-other", stamp="2024-01-01T00:00:00Z")
    idx.put("c3", "2", "old2-mine", "old2-other", stamp="2024-01-01T00:00:00Z")

    new_rows = {"1": ("new-mine", "new-other"), "3": ("three-mine", "three-other")}
    idx.rebuild("c3", new_rows, stamp="2024-02-01T00:00:00Z")

    assert idx.stamp("c3") == "2024-02-01T00:00:00Z"

    db = idx._conn()
    keys = sorted(r[0] for r in db.execute("SELECT key FROM part_rows WHERE conv=?", ("c3",)).fetchall())
    assert keys == ["1", "3"]


def test_rebuild_with_empty_rows_clears_all(tmp_path):
    idx = FileIndex(tmp_path / "index.db")
    idx.put("c4", "1", "a", "b", stamp="2024-01-01T00:00:00Z")
    idx.rebuild("c4", {}, stamp="2024-03-01T00:00:00Z")

    assert idx.stamp("c4") == "2024-03-01T00:00:00Z"
    db = idx._conn()
    count = db.execute("SELECT COUNT(*) FROM part_rows WHERE conv=?", ("c4",)).fetchone()[0]
    assert count == 0


def test_stamp_after_rebuild_reflects_new_stamp(tmp_path):
    idx = FileIndex(tmp_path / "index.db")
    idx.put("c5", "1", "x", "y", stamp="first")
    assert idx.stamp("c5") == "first"
    idx.rebuild("c5", {"1": ("a", "b")}, stamp="second")
    assert idx.stamp("c5") == "second"
