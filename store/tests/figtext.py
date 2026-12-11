"""Read the text of every page of an OpenPencil .fig file, with the standard library only.

A .fig is a zip holding `canvas.fig`, `thumbnail.png` and `meta.json`. `canvas.fig` is the Figma "kiwi" container:
8 bytes `fig-kiwi`, 4 bytes version, then chunks of (uint32 length, bytes). Chunk 0 is the binary schema, chunk 1 the document
(`Message`). Each chunk is raw deflate, or zstd when it starts with the zstd magic (OpenPencil writes zstd; `zstd_pure.py` reads it).
The document is a list of `nodeChanges`; a node has `guid`, `parentIndex.guid`, `type` and, for TEXT nodes, `textData.characters`.
A page is a CANVAS node; a text belongs to the page at the top of its parent chain.

What this does NOT read: text that only exists as an override inside a component instance, text drawn as vector paths, and the
thumbnail. The diagram files here use none of these (every box is a frame holding two TEXT nodes). Nodes whose parent chain does
not end at a page are ignored. Anything the schema does not name raises ValueError, so a format change fails loudly.
"""

from __future__ import annotations

import struct
import zipfile
import zlib
from pathlib import Path
from typing import Any

import zstd_pure

BUILTIN = ("bool", "byte", "int", "uint", "float", "string", "int64", "uint64")
ZSTD_MAGIC = b"\x28\xb5\x2f\xfd"
HIDDEN_PAGE = "Internal Only Canvas"  # a page OpenPencil adds to every file; it holds no picture


class _Reader:
    def __init__(self, data: bytes) -> None:
        self.b = data
        self.i = 0

    def byte(self) -> int:
        v = self.b[self.i]
        self.i += 1
        return v

    def uvar(self) -> int:
        v = shift = 0
        while True:
            c = self.byte()
            v |= (c & 127) << shift
            shift += 7
            if c < 128:
                return v

    def ivar(self) -> int:
        v = self.uvar()
        return ~(v >> 1) if v & 1 else v >> 1

    def string(self) -> str:
        j = self.b.index(0, self.i)
        v = self.b[self.i : j].decode("utf-8")
        self.i = j + 1
        return v

    def flt(self) -> float:
        first = self.byte()
        if first == 0:
            return 0.0
        bits = first | self.byte() << 8 | self.byte() << 16 | self.byte() << 24
        bits = ((bits << 23) | (bits >> 9)) & 0xFFFFFFFF
        return struct.unpack("<f", struct.pack("<I", bits))[0]


Defs = list[tuple[str, int, list[tuple[str, int, int, int]]]]


def _schema(data: bytes) -> Defs:
    r = _Reader(data)
    defs: Defs = []
    for _ in range(r.uvar()):
        name, kind = r.string(), r.byte()
        fields = []
        for _ in range(r.uvar()):
            fields.append((r.string(), r.ivar(), r.byte(), r.uvar()))
        defs.append((name, kind, fields))
    return defs


def _value(r: _Reader, defs: Defs, t: int) -> Any:
    if t < 0:
        kind = BUILTIN[~t]
        if kind == "bool":
            return bool(r.byte())
        if kind == "byte":
            return r.byte()
        if kind == "int":
            return r.ivar()
        if kind == "float":
            return r.flt()
        if kind == "string":
            return r.string()
        return r.uvar()
    name, kind, fields = defs[t]
    if kind == 0:  # enum
        v = r.uvar()
        return next((fn for fn, _, _, val in fields if val == v), v)
    if kind == 1:  # struct
        return {fn: _field(r, defs, ft, arr) for fn, ft, arr, _ in fields}
    out: dict[str, Any] = {}  # message
    while True:
        fid = r.uvar()
        if fid == 0:
            return out
        for fn, ft, arr, val in fields:
            if val == fid:
                out[fn] = _field(r, defs, ft, arr)
                break
        else:
            raise ValueError(f"field {fid} is not in {name}")


def _field(r: _Reader, defs: Defs, t: int, arr: int) -> Any:
    if arr:
        return [_value(r, defs, t) for _ in range(r.uvar())]
    return _value(r, defs, t)


def _chunk(c: bytes) -> bytes:
    return zstd_pure.decompress(c) if c[:4] == ZSTD_MAGIC else zlib.decompress(c, -15)


def load_document(path: Path) -> dict[str, Any]:
    """The decoded document of a .fig file."""
    with zipfile.ZipFile(path) as z:
        data = z.read("canvas.fig")
    if not data.startswith(b"fig-kiwi"):
        raise ValueError(f"{path.name}: not a fig-kiwi file")
    pos, chunks = 12, []
    while pos + 4 <= len(data):
        (n,) = struct.unpack_from("<I", data, pos)
        chunks.append(data[pos + 4 : pos + 4 + n])
        pos += 4 + n
    defs = _schema(_chunk(chunks[0]))
    root = next(i for i, d in enumerate(defs) if d[0] == "Message")
    return _value(_Reader(_chunk(chunks[1])), defs, root)


def page_texts(path: Path) -> dict[str, list[str]]:
    """Every page name of the file with the text of each TEXT node on it (empty strings included)."""
    nodes = load_document(path)["nodeChanges"]
    key = lambda g: (g["sessionID"], g["localID"])  # noqa: E731
    by_guid = {key(n["guid"]): n for n in nodes}
    pages: dict[str, list[str]] = {n["name"]: [] for n in nodes if n.get("type") == "CANVAS"}
    for n in nodes:
        if n.get("type") != "TEXT":
            continue
        up: dict[str, Any] | None = n
        while up is not None and up.get("type") != "CANVAS":
            parent = up.get("parentIndex")
            up = by_guid.get(key(parent["guid"])) if parent else None
        if up is not None:
            pages[up["name"]].append(n.get("textData", {}).get("characters", ""))
    return pages
