"""What a tool source is, and the canonical form of a tool that is hashed and signed.

A SOURCE is one place tools come from: a built-in ability of Margin, an MCP server the person added, or whatever comes next.
Everything generic (the catalog, a job's tool list, the approval, a run) talks to this interface and names no source.

A TOOL has an id `<source id>/<tool name>`, a text the person can read (name, title, description, inputs), and a label:
  "yes"      Margin's own code, and it only reads;
  "claimed"  an outside server SAYS it only reads (Margin cannot check this);
  "no"       it can change things. Anything we do not know is "no".
What is signed per tool is its HASH: sha256 of the canonical JSON of its `basis`. The desktop app computes the same bytes
(desktop/schedule/toolsigning.js), and the shared vectors in tests/vectors/tool-hash-vectors.json keep the two identical.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field

from ..connectors.base import Account, ToolReply

MAX_SAFE_INTEGER = 2**53 - 1  # larger whole numbers are not exact in JavaScript, so they cannot be hashed the same way there

READ_YES, READ_CLAIMED, READ_NO = "yes", "claimed", "no"
READ_LABELS = (READ_YES, READ_CLAIMED, READ_NO)


class CanonicalError(ValueError):
    """A value that cannot be written the one way Python and the desktop app both write it."""


def _text(value: str) -> str:
    try:
        value.encode("utf-8")
    except UnicodeEncodeError as error:
        raise CanonicalError("a text with a broken character cannot be signed") from error
    out = ['"']
    for char in value:
        code = ord(char)
        if char == '"':
            out.append('\\"')
        elif char == "\\":
            out.append("\\\\")
        elif code == 0x08:
            out.append("\\b")
        elif code == 0x09:
            out.append("\\t")
        elif code == 0x0A:
            out.append("\\n")
        elif code == 0x0C:
            out.append("\\f")
        elif code == 0x0D:
            out.append("\\r")
        elif code < 0x20:
            out.append(f"\\u{code:04x}")
        else:
            out.append(char)
    out.append('"')
    return "".join(out)


def _write(value: object, out: list[str]) -> None:
    if value is None:
        out.append("null")
    elif value is True:
        out.append("true")
    elif value is False:
        out.append("false")
    elif isinstance(value, int):
        if abs(value) > MAX_SAFE_INTEGER:
            raise CanonicalError("a whole number is too large to be signed exactly")
        out.append(str(value))
    elif isinstance(value, float):
        raise CanonicalError("a decimal number cannot be signed (it is written differently in different programs)")
    elif isinstance(value, str):
        out.append(_text(value))
    elif isinstance(value, (list, tuple)):
        out.append("[")
        for i, item in enumerate(value):
            if i:
                out.append(",")
            _write(item, out)
        out.append("]")
    elif isinstance(value, dict):
        if not all(isinstance(k, str) for k in value):
            raise CanonicalError("a name in a record must be text")
        out.append("{")
        for i, key in enumerate(sorted(value, key=lambda k: k.encode("utf-8", "surrogatepass"))):  # code point order, the same as UTF-8 byte order
            if i:
                out.append(",")
            out.append(_text(key))
            out.append(":")
            _write(value[key], out)
        out.append("}")
    else:
        raise CanonicalError(f"a {type(value).__name__} cannot be signed")


def canonical_json(value: object) -> bytes:
    """The one way a record is written to be hashed: keys in code point order, no spaces, UTF-8, whole numbers only."""
    out: list[str] = []
    _write(value, out)
    return "".join(out).encode("utf-8")


def tool_hash(basis: object) -> str:
    return hashlib.sha256(canonical_json(basis)).hexdigest()


def text_basis(name: str, title: str, description: str, schema: dict, annotations: dict) -> dict:
    """What is hashed for a tool whose words come from outside: all of them, so any change to any word is seen."""
    return {"name": name, "title": title, "description": description, "schema": schema, "annotations": annotations}


def fixed_basis(tag: str, name: str, contract: str) -> dict:
    """What is hashed for Margin's own tool: its source, its name and a `contract` version, NOT its wording. A Margin update that
    rewords a tool must not void every task; whoever gives a tool more power raises the contract."""
    return {"builtin": tag, "name": name, "contract": contract}


@dataclass(frozen=True)
class ToolInfo:
    name: str
    title: str
    description: str
    schema: dict
    annotations: dict
    read_only: str
    basis: dict

    @property
    def hash(self) -> str:
        return tool_hash(self.basis)

    @classmethod
    def of(cls, name: str, title: str, description: str, schema: dict, annotations: dict, read_only: str, basis: dict | None = None) -> ToolInfo:
        if read_only not in READ_LABELS:
            raise ValueError(f"read_only must be one of {READ_LABELS}")
        return cls(name, title, description, schema, annotations, read_only, basis if basis is not None else text_basis(name, title, description, schema, annotations))


@dataclass
class Catalog:
    """A source's tools, or the plain reason they could not be listed. `skipped` says which tools were left out and why."""

    ok: bool
    reason: str = ""
    tools: list[ToolInfo] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)


class ToolSource:
    id = ""  # stable, never reused; letters, digits, - and _
    label = ""  # the name the PERSON knows it by (for an outside server: the name they gave it, never the server's own claim)
    origin = "Built in"  # where it runs, in plain words
    kind = "built_in"  # for grouping only: generic code never branches on it
    description = ""
    unattended = True  # can run with nobody watching
    results_untrusted = False  # True: what it returns is written by a stranger and is wrapped as data
    has_instances = False  # True: a grant names accounts or similar inside the source
    max_instances = 5
    excludes: tuple[str, ...] = ()  # ids of sources that cannot be in the same job
    has_secret = False  # it holds a token or key (never shown)
    chat_only: frozenset[str] = frozenset()  # tools that work in a chat only: a scheduled task cannot be given them (a change the person must approve in the desktop approval window)
    private_data = True  # what its tools return is from a linked account or an outside server (privacy.py); only a source of Margin's own that touches nothing of the person's says False

    def available(self) -> bool:
        """Whether this store can use it at all right now."""
        return True

    def setup_needed(self) -> str | None:
        return None

    def identity(self) -> str:
        """What is signed about the source itself: `<kind>|...`. Changing it voids the approvals that hold it."""
        raise NotImplementedError

    def instances(self) -> list[Account]:
        return []

    def normalize_instance(self, raw: object) -> str:
        if not isinstance(raw, str) or not raw.strip():
            raise ValueError(f"{self.label}: each account must be a non-empty text")
        return raw.strip().lower()

    def catalog(self, timeout: float) -> Catalog:
        raise NotImplementedError

    def call(self, tool: str, args: dict, grant: dict, state: dict) -> ToolReply:
        """Run one tool. `grant` is {"source": id, "tools": [names], "instances": [...]}. The caller has already checked the grant."""
        raise NotImplementedError

    def prompt(self, grant: dict, job: dict) -> str:
        return ""

    def finish(self, state: dict) -> None:
        """Called once when a run ends, however it ended."""
