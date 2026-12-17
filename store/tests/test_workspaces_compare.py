"""same_content (workspaces_migrate): compares two SQLite databases by streaming per-table digests, never a full dump held in memory (C-289 item 1)."""

from __future__ import annotations

import sqlite3
import struct
import tracemalloc
from collections.abc import Sequence
from pathlib import Path

from chatstore.workspaces_migrate import differing_parts, same_content

SCHEMA = ["CREATE TABLE docs (tbl TEXT, id TEXT, data TEXT)", "CREATE TABLE extra (k INTEGER PRIMARY KEY, v)"]


def make(path: Path, rows: Sequence[tuple[object, ...]], schema: Sequence[str] = SCHEMA, extra: Sequence[tuple[object, ...]] = ()) -> Path:
    db = sqlite3.connect(path)
    try:
        for stmt in schema:
            db.execute(stmt)
        db.executemany("INSERT INTO docs VALUES (?, ?, ?)", rows)
        if extra:
            db.executemany("INSERT INTO extra VALUES (?, ?)", extra)
        db.commit()
    finally:
        db.close()
    return path


ROWS = [("c", "1", "alpha"), ("c", "2", "beta"), ("n", "1", "gamma")]


def test_equal_copies_are_the_same_and_leave_no_side_files(tmp_path: Path):
    a, b = make(tmp_path / "a.db", ROWS), make(tmp_path / "b.db", ROWS)
    assert same_content(a, b) and differing_parts(a, b) == []
    assert sorted(p.name for p in tmp_path.iterdir()) == ["a.db", "b.db"]


def test_row_order_is_not_a_difference(tmp_path: Path):
    assert same_content(make(tmp_path / "a.db", ROWS), make(tmp_path / "b.db", ROWS[::-1]))


def test_one_cell_differs(tmp_path: Path):
    a, b = make(tmp_path / "a.db", ROWS), make(tmp_path / "b.db", [*ROWS[:2], ("n", "1", "gammA")])
    assert differing_parts(a, b) == ["docs"]  # same row counts, other content, and it says which table


def test_an_extra_and_a_missing_row(tmp_path: Path):
    a = make(tmp_path / "a.db", ROWS)
    assert differing_parts(a, make(tmp_path / "more.db", [*ROWS, ("n", "2", "x")])) == ["docs"]
    assert differing_parts(a, make(tmp_path / "less.db", ROWS[:2])) == ["docs"]
    assert not same_content(make(tmp_path / "less2.db", ROWS[:2]), a)


def test_a_duplicate_row_is_not_swallowed(tmp_path: Path):
    a = make(tmp_path / "a.db", [*ROWS, ROWS[0]])
    b = make(tmp_path / "b.db", [*ROWS, ROWS[1]])
    assert not same_content(a, b)


def test_duplicate_rows_count(tmp_path: Path):
    """(A,A) vs (A) and (A,B) vs (A,A): where an xor of the row hashes would cancel or collide, the sum plus the count must not."""
    a, b = ROWS[0], ROWS[1]
    assert not same_content(make(tmp_path / "aa.db", [a, a]), make(tmp_path / "a.db", [a]))
    assert not same_content(make(tmp_path / "aab.db", [a, a, b]), make(tmp_path / "b.db", [b]))  # xor would call these equal
    assert not same_content(make(tmp_path / "ab.db", [a, b]), make(tmp_path / "aa2.db", [a, a]))
    assert same_content(make(tmp_path / "ab1.db", [a, b]), make(tmp_path / "ba.db", [b, a]))


def test_duplicated_rows_that_differ_with_the_same_count_and_xor(tmp_path: Path):
    """(A,A,X) vs (B,B,X) and (A,A,B,B) vs (C,C,D,D): same row count, and the xor of the row hashes is the same (a duplicate cancels itself), so only the sum tells them apart."""
    a, b, c, d, x = ("c", "1", "a"), ("c", "2", "b"), ("c", "3", "c"), ("c", "4", "d"), ("n", "9", "x")
    assert not same_content(make(tmp_path / "aax.db", [a, a, x]), make(tmp_path / "bbx.db", [b, b, x]))
    assert not same_content(make(tmp_path / "aabb.db", [a, a, b, b]), make(tmp_path / "ccdd.db", [c, c, d, d]))


def test_different_table_sets(tmp_path: Path):
    a = make(tmp_path / "a.db", ROWS)
    b = make(tmp_path / "b.db", ROWS, schema=SCHEMA[:1])
    assert not same_content(a, b) and not same_content(b, a)
    assert "extra" in differing_parts(a, b)


def test_different_schema_with_the_same_rows(tmp_path: Path):
    a = make(tmp_path / "a.db", ROWS)
    b = make(tmp_path / "b.db", ROWS, schema=["CREATE TABLE docs (tbl TEXT, id TEXT, data TEXT NOT NULL)", SCHEMA[1]])
    assert differing_parts(a, b) == ["schema"]


def test_an_index_is_part_of_the_schema(tmp_path: Path):
    a = make(tmp_path / "a.db", ROWS)
    b = make(tmp_path / "b.db", ROWS, schema=[*SCHEMA, "CREATE INDEX i ON docs (id)"])
    assert differing_parts(a, b) == ["schema"]


def test_null_empty_blob_text_and_number_types_all_differ(tmp_path: Path):
    kinds: list[object] = [None, "", b"", 0, 0.0, "0", b"0", 1, 1.0, "1"]
    untyped = ["CREATE TABLE docs (tbl, id, data)"]  # no column affinity: 0 stays 0 and is not turned into '0'
    dbs = [make(tmp_path / f"k{i}.db", [("c", "1", v)], schema=untyped) for i, v in enumerate(kinds)]
    for i, x in enumerate(dbs):
        for j, y in enumerate(dbs):
            assert same_content(x, y) == (i == j), (kinds[i], kinds[j])


def test_floats_compare_exactly(tmp_path: Path):
    """The comparator defines float equality as the same double: the digest uses float.hex(), so two doubles one step apart are different. Explicit
    literals only, no arithmetic in the expectation; the test first proves the literals really are different doubles. (-0.0 and NaN are not asserted:
    whether SQLite keeps them is a build detail.)"""
    tenth, next_up, sum_error = 0.1, 0.10000000000000002, 0.30000000000000004
    assert struct.pack("<d", tenth) != struct.pack("<d", next_up)
    assert struct.pack("<d", tenth) != struct.pack("<d", sum_error)
    dbs = {v: make(tmp_path / f"{i}.db", [("c", "1", v)], schema=["CREATE TABLE docs (tbl, id, data)"]) for i, v in enumerate([tenth, next_up, sum_error])}
    twin = make(tmp_path / "twin.db", [("c", "1", 0.1)], schema=["CREATE TABLE docs (tbl, id, data)"])
    assert same_content(dbs[tenth], twin)
    assert not same_content(dbs[tenth], dbs[next_up])
    assert not same_content(dbs[tenth], dbs[sum_error])


def test_columns_that_swap_values_differ(tmp_path: Path):
    a = make(tmp_path / "a.db", [("c", "1", "x")])
    b = make(tmp_path / "b.db", [("1", "c", "x")])
    assert not same_content(a, b)


def test_an_unreadable_file_is_different(tmp_path: Path):
    a = make(tmp_path / "a.db", ROWS)
    junk = tmp_path / "junk.db"
    junk.write_bytes(b"this is not a database at all" * 50)
    assert not same_content(a, junk) and not same_content(junk, a)
    assert not same_content(a, tmp_path / "missing.db")


def test_a_big_database_is_compared_in_bounded_memory(tmp_path: Path):
    rows = [("c", str(i), f"row {i} " + "x" * 200) for i in range(200_000)]  # about 45 MB of text: a full dump would be at least that
    a, b = make(tmp_path / "a.db", rows), make(tmp_path / "b.db", rows)
    c = make(tmp_path / "c.db", [*rows[:-1], ("c", "199999", "changed")])
    tracemalloc.start()
    try:
        same = same_content(a, b)
        different = same_content(a, c)
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    assert same and not different
    assert peak < 5_000_000, peak
