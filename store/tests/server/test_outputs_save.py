"""outputs_routes.save: a cut tool result is kept whole and output_read gives the rest back; privacy is decided from the tool's name."""

from __future__ import annotations

import json
from pathlib import Path

from chatstore import outputs_routes
from chatstore.digest import OutputStore, output_read, configure


def body(**fields: object) -> bytes:
    return json.dumps(fields).encode()


def test_saved_text_is_readable_with_output_read(tmp_path: Path) -> None:
    pool = OutputStore(tmp_path / "outputs")
    configure(pool)
    try:
        status, reply = outputs_routes.save(body(text="a" * 100 + "TAIL", tool="read_file"), lambda: pool, lambda name: False)
        assert status == 200
        assert output_read(reply["id"], 100, 10).startswith("TAIL")
        assert any((tmp_path / "outputs").iterdir())  # a public tool's text is a file
    finally:
        configure(None)


def test_a_private_tool_is_kept_in_memory_only(tmp_path: Path) -> None:
    pool = OutputStore(tmp_path / "outputs")
    status, reply = outputs_routes.save(body(text="secret mail", tool="gmail_read"), lambda: pool, lambda name: name == "gmail_read")
    assert status == 200
    assert not (tmp_path / "outputs").exists() or not any((tmp_path / "outputs").iterdir())
    assert pool.load(reply["id"]) == "secret mail"


def test_a_bad_body_is_400(tmp_path: Path) -> None:
    pool = OutputStore(tmp_path / "outputs")
    for raw in (b"not json", body(text="x"), body(tool="t"), body(text="", tool="t"), body(text=3, tool="t"), b"[1]"):
        assert outputs_routes.save(raw, lambda: pool, lambda name: False)[0] == 400
