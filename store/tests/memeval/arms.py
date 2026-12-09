"""The arms: what the model has after a compaction. One switch per arm (section 12 of the plan). A0 is today's code path."""

from __future__ import annotations

import importlib.util
from dataclasses import dataclass


@dataclass(frozen=True)
class Arm:
    name: str
    description: str
    pins: bool = False  # the planted facts are pinned into the system message (upper bound for what pins give)
    ledger: bool = False  # the actions ledger is in the frame (slice 1)
    tree: bool = False  # the summary tree: a node per compaction, and the manifest replaces the hint (slice 4)


ARMS = {
    "A0": Arm("A0", "today: framed summary + episodes hint + file tools + notebook tools + search_chats"),
    "A1": Arm("A1", "A0 + pins for the planted facts (upper bound for pins)", pins=True),
    "A2": Arm("A2", "A0 + actions ledger lines in the frame, and the hint that names the ledger files (slice 1)", ledger=True),
    "A3": Arm("A3", "A2 + the summary tree: one node per compaction, the manifest replaces the hint, a budget of 2 notes and 1 exact-words lookup (slice 4)", ledger=True, tree=True),
}


def unavailable(arm: Arm) -> str | None:
    """Why an arm cannot run yet, or None. A2 needs the ledger module slice 1 adds; the arm then runs by itself, no harness change."""
    if arm.ledger and importlib.util.find_spec("chatstore.ledger") is None:
        return "slice 1 (the actions ledger, store/src/chatstore/ledger.py) is not merged"
    if arm.tree and importlib.util.find_spec("chatstore.memory_tree") is None:
        return "slice 4 (the summary tree, store/src/chatstore/memory_tree.py) is not merged"
    return None
