"""Row patch (C-447): change named fields of a stored row inside the store, so two writers (the app and `margin chats`) never overwrite
each other with a whole row they read earlier. This file checks the request and merges one row; `Store.patch` (db.py) does the writing."""

from __future__ import annotations

from dataclasses import dataclass, field

MAX_OPS = 500
_KEYS = {"id", "set", "unset", "append", "remove", "expect"}
# per table: fields a patch never touches (they must go through put, where the workspace rules run, or they tie a row to its parent)
_REFUSED = {"conversations": {"id", "workspaceId", "cwd"}, "messages": {"id", "convId"}, "groups": {"id"}}


@dataclass(frozen=True)
class Op:
    id: str
    set: dict[str, object] = field(default_factory=dict)
    unset: tuple[str, ...] = ()
    append: dict[str, list[str]] = field(default_factory=dict)
    remove: dict[str, list[str]] = field(default_factory=dict)
    expect: dict[str, object] = field(default_factory=dict)


class ExpectFailed(Exception):
    """An `expect` did not match: `index` is the op, `current` the stored values of the fields it named."""

    def __init__(self, index: int, current: dict[str, object]) -> None:
        super().__init__(f"expected value differs at {index}")
        self.index = index
        self.current = current


def _fields(body: dict[str, object], key: str) -> dict[str, object]:
    value = body.get(key, {})
    if not isinstance(value, dict) or not all(isinstance(k, str) for k in value):
        raise ValueError(f"{key} must be an object")
    return value


def _lists(body: dict[str, object], key: str) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for name, ids in _fields(body, key).items():
        if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
            raise ValueError(f"{key}.{name} must be a list of strings")
        out[name] = ids
    return out


def validate(table: str, body: object) -> list[Op]:
    """The ops of a request body, or ValueError (nothing has been written yet)."""
    if not isinstance(body, dict) or not isinstance(body.get("patches"), list):
        raise ValueError("patches must be a list")  # noqa: TRY004 (the route answers 400 for ValueError)
    raw = body["patches"]
    if not 1 <= len(raw) <= MAX_OPS:
        raise ValueError(f"patches must hold 1 to {MAX_OPS} operations")
    refused = _REFUSED.get(table, {"id"})
    ops: list[Op] = []
    for item in raw:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]:
            raise ValueError("each patch needs an id")
        if set(item) - _KEYS:
            raise ValueError(f"unknown patch field: {min(set(item) - _KEYS)}")
        unset = item.get("unset", [])
        if not isinstance(unset, list) or not all(isinstance(k, str) for k in unset):
            raise ValueError("unset must be a list of field names")
        parsed = Op(item["id"], _fields(item, "set"), tuple(unset), _lists(item, "append"), _lists(item, "remove"), _fields(item, "expect"))
        touched = [*parsed.set, *parsed.unset, *parsed.append, *parsed.remove]
        for name in touched:
            if name in refused:
                raise ValueError(f"{name} cannot be changed by a patch")
        if set(parsed.set) & set(parsed.unset):
            raise ValueError("a field cannot be in both set and unset")
        ops.append(parsed)
    return ops


def merge(doc: dict, op: Op) -> dict:
    """The row after `op`: set, then unset, then append (each id not already there, in order), then remove. `doc` is not changed."""
    out = dict(doc)
    out.update(op.set)
    for name in op.unset:
        out.pop(name, None)
    for name, ids in op.append.items():
        have = _list(out, name)
        out[name] = have + [i for i in dict.fromkeys(ids) if i not in have]
    for name, ids in op.remove.items():
        if name in out:
            drop = set(ids)
            out[name] = [i for i in _list(out, name) if i not in drop]
    return out


def _list(doc: dict, name: str) -> list:
    value = doc.get(name)
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValueError(f"{name} is not a list")  # noqa: TRY004
    return list(value)


def matches(doc: dict, op: Op) -> bool:
    return all(doc.get(name) == want for name, want in op.expect.items())  # an absent field equals null
