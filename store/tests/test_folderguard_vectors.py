"""The workspaces folder guard (docs/plans/workspaces.md 6.1, slice W2), over the store's HTTP API with the wiring the app uses.

`vectors/folderguard.json` holds the cases (at least 40, both answers); `wsguard_world.py` builds the throwaway world they run in."""

from __future__ import annotations

import json
import unicodedata
from pathlib import Path

import pytest

from wsguard_world import World
from repo_paths import TESTS

VECTORS = json.loads((TESTS / "vectors" / "folderguard.json").read_text(encoding="utf-8"))["cases"]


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
