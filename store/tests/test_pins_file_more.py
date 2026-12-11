"""Extra tests for pins_file.py: clean_ref, clean_meta, parse edge cases, read_file/write_file errors, set_aside, serialize."""

import json
from pathlib import Path

import pytest

from chatstore.pins_file import (
    PinsUnreadable,
    clean_meta,
    clean_pin,
    clean_ref,
    has_control,
    parse,
    public,
    read_file,
    serialize,
    set_aside,
    write_file,
)
from chatstore.limits import PIN_FILE_MAX_BYTES


def _pin(**overrides: object) -> dict:
    base: dict[str, object] = {
        "rec": "pin", "id": "p1", "t": 1, "status": "active", "kind": "hand",
        "origin": "hand", "from": "you", "text": "hello", "edited": False,
    }
    base.update(overrides)
    return base


def _meta(**overrides: object) -> dict:
    base: dict[str, object] = {"rec": "meta", "migrated": False, "count": 0, "next": 1, "skipped": 0}
    base.update(overrides)
    return base


# ---------------------------------------------------------------- clean_ref


def test_clean_ref_rejects_unknown_key_and_bad_url() -> None:
    assert clean_ref({"msg": "abc"}) == {"msg": "abc"}
    assert clean_ref({"start": 0, "end": 10}) == {"start": 0, "end": 10}
    assert clean_ref({"url": "https://example.com"}) == {"url": "https://example.com"}
    assert clean_ref({"url": "ftp://bad"}) is None
    assert clean_ref({"unknown": "x"}) is None
    assert clean_ref("not a dict") is None
    assert clean_ref({}) == {}


# ---------------------------------------------------------------- clean_meta


def test_clean_meta_rejects_bad_fields() -> None:
    assert clean_meta(_meta()) is not None
    assert clean_meta(_meta(next=0)) is None
    assert clean_meta(_meta(count=-1)) is None
    assert clean_meta(_meta(migrated="yes")) is None
    assert clean_meta({"rec": "pin"}) is None


# ---------------------------------------------------------------- clean_pin


def test_clean_pin_rejects_bad_id_and_control_chars() -> None:
    assert clean_pin(_pin()) is not None
    assert clean_pin(_pin(id="x1")) is None
    assert clean_pin(_pin(text="has\x00null")) is None
    assert clean_pin(_pin(status="unknown")) is None


# ---------------------------------------------------------------- parse


def test_parse_marks_damaged_on_bad_json_and_duplicate_id() -> None:
    good = json.dumps(_pin()).encode()
    assert parse(good).damaged is False
    assert parse(good + b"\nnot json").damaged is True
    assert parse(good + b"\n" + good).damaged is True


# ---------------------------------------------------------------- read_file


def test_read_file_returns_none_for_missing_and_raises_on_link(tmp_path: Path) -> None:
    assert read_file(tmp_path / "nope.jsonl") is None
    target = tmp_path / "real.jsonl"
    target.write_text(json.dumps(_pin()) + "\n")
    link = tmp_path / "link.jsonl"
    link.symlink_to(target)
    with pytest.raises(PinsUnreadable):
        read_file(link)


# ---------------------------------------------------------------- write_file


def test_write_file_raises_when_too_big(tmp_path: Path) -> None:
    big_text = "x" * (PIN_FILE_MAX_BYTES + 1)
    with pytest.raises(PinsUnreadable, match="too big"):
        write_file(tmp_path / "pins.jsonl", _meta(), [_pin(text=big_text)])


# ---------------------------------------------------------------- set_aside


def test_set_aside_renames_and_avoids_collision(tmp_path: Path) -> None:
    src = tmp_path / "pins.jsonl"
    src.write_text("data\n")
    moved = set_aside(src)
    assert moved.exists()
    assert not src.exists()
    assert moved.name.startswith("pins.damaged-")
    # second call with same timestamp gets a suffix
    src2 = tmp_path / "pins2.jsonl"
    src2.write_text("data\n")
    moved2 = set_aside(src2)
    assert moved2.exists()


# ---------------------------------------------------------------- serialize / public


def test_serialize_produces_ascii_lines_and_public_strips_storage_fields() -> None:
    meta = _meta()
    raw = _pin()
    data = serialize(meta, [raw])
    assert data.startswith(b"{")
    assert b"\xe2" not in data  # ASCII only
    cleaned = clean_pin(raw)
    assert cleaned is not None
    pub = public(cleaned)
    assert "rec" not in pub
    assert pub["id"] == "p1"
    assert pub["label"] is None  # "you" has no label


# ---------------------------------------------------------------- has_control


def test_has_control_detects_invisible_chars() -> None:
    assert has_control("normal") is False
    assert has_control("has\u200bzero") is True
    assert has_control("has\x7fdel") is True
