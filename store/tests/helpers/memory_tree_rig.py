"""Memory-tree test objects moved out of test_memory_tree.py."""

import json
from pathlib import Path

from chatstore import memory_tree
from chatstore.chatdirs import ChatDirs
from chatstore.episodes import save_episode

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"


PRIVATE = {"gmail_read"}


def private_tool(name: str) -> bool:
    return name in PRIVATE


def call(call_id: str, name: str, **arguments: object) -> dict:
    return {
        "id": call_id,
        "type": "function",
        "function": {"name": name, "arguments": json.dumps(arguments)},
    }


def assistant(*calls: dict, text: str = "") -> dict:
    return {
        "role": "assistant",
        "content": text,
        "toolCalls": json.dumps(list(calls)),
        "id": "a-" + calls[0]["id"],
        "timestamp": 1765290123000,
    }


def result(call_id: str, text: str) -> dict:
    return {
        "role": "tool",
        "content": text,
        "toolCallId": call_id,
        "id": "t-" + call_id,
    }


def user(text: str, stamp: int = 1765290000000) -> dict:
    return {
        "role": "user",
        "content": text,
        "id": f"u-{abs(hash(text)) % 99999}",
        "timestamp": stamp,
    }


ORDERS = [
    user(
        "Let's set up the orders database. We decided to use PostgreSQL instead of MongoDB for the orders. The budget we agreed is 48,200 cedis."
    ),
    assistant(
        call("c1", "sandbox_run", command="alembic upgrade head"),
        text="Running the migration.",
    ),
    result(
        "c1",
        'Running upgrade\nsqlalchemy.exc.ProgrammingError: UndefinedColumn: column "total" of relation "orders" does not exist\nE-4471 migration 0004 failed',
    ),
    {
        "role": "assistant",
        "content": "The migration failed on a missing column.",
        "id": "a2",
        "timestamp": 1765290999000,
    },
    user(
        "From now on keep answers to three bullets. Always show the SQL.", 1765291200000
    ),
]


def dirs_of(tmp_path: Path) -> ChatDirs:
    return ChatDirs.at(tmp_path)


def saved(
    tmp_path: Path,
    index: int = 1,
    messages: list[dict] | None = None,
    summary: str = "Orders database set up.",
) -> dict:
    d = dirs_of(tmp_path)
    save_episode(d, CONV, index, messages or ORDERS, summary, private_tool=private_tool)
    return memory_tree.record_episode(d, CONV, index, messages or ORDERS, summary)


def folder_of(tmp_path: Path) -> Path:
    return tmp_path / "chats" / CONV / "episodes"
