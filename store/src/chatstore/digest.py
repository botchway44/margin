"""Code reads the long things so the model does not have to: one HTML-to-text, the newest email only, and a long tool result
shortened WITHOUT losing the rest.

  * html_to_text: the one converter (web pages and email bodies both use it).
  * email_latest: the newest message of a thread. Quoted history, forwarded headers and the signature are left out, with one line
    saying how many messages that was. The whole text stays readable through output_read.
  * clip_with_ref: a result longer than the limit is saved whole; the model gets the head, the tail and
    `[full text: output_read id=...]`. The tool `output_read(id, offset, length)` returns any piece.

Where outputs live, and what is private (decided here, tested in tests/ledger/test_digest.py):
  * A public output (the web, Margin's own tools, the built-in file and shell tools) is written to the pool, `ChatDirs.outputs()` (<data dir>/cache/outputs/<id>.txt; the old <data dir>/outputs/ while it is still there). The data dir is the store's own
    (`datadir.data_dir()`: ~/.margin, or MARGIN_DATA_DIR for a throwaway instance; the store points it at its --db folder).
  * A PRIVATE output (a linked account, the signed-in browser or an outside tool: privacy.is_private) is never written to disk. It is kept in this
    process's memory only, bounded, and is gone when the store restarts (output_read then says so). The model could read all of
    it before, inside the one reply; nothing private is now stored anywhere it was not.
  * An id is 24 random URL-safe characters. output_read checks it against ^[A-Za-z0-9_-]{16,64}$ before any file is touched, so
    "../x", "a/b", NUL bytes and the like never reach the disk.
  * A public output that a ledger line points at (ledger.py) is also copied to <the chat's folder>/episodes/outputs/<id>.txt (`ChatDirs.outputs_in`), and `load` falls
    back to that copy, so the pointer outlives the cleanup below. Cleanup never touches those copies.
  * Cleanup: files older than MAX_AGE_SECONDS (30 days) go, then the oldest go until the folder is under MAX_BYTES (500 MB). It runs
    when the store starts and after every CLEAN_EVERY saves. Nothing else ever deletes them.
"""

from __future__ import annotations

import re
import secrets
import threading
import time
from collections import OrderedDict
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin

from .chatdirs import ChatDirs
from .datadir import data_dir
from .limits import OUTPUT_MAX_AGE_SECONDS, OUTPUT_POOL_MAX_BYTES

CHAT_CLIP = 6000  # characters of a long tool result the model sees in a chat (head + tail); the rest is one output_read away
HEAD_SHARE = 0.8  # of the limit: the head; the rest is the tail (the end of a page or thread often holds the answer)
READ_MAX = 8000  # the most output_read returns in one call
READ_DEFAULT = 4000
MAX_AGE_SECONDS = OUTPUT_MAX_AGE_SECONDS  # 30 days (limits.py)
MAX_BYTES = OUTPUT_POOL_MAX_BYTES  # 500 MB
CLEAN_EVERY = 25
MEMORY_ENTRIES = 64  # private outputs kept in memory
MEMORY_CHARS = 16_000_000
MAX_LINKS = 30
ID_PATTERN = re.compile(r"[A-Za-z0-9_-]{16,64}")


def valid_id(ident: object) -> bool:
    return isinstance(ident, str) and ID_PATTERN.fullmatch(ident) is not None


class OutputStore:
    """Saved tool outputs: files for public ones, memory for private ones."""

    def __init__(self, root: Path, max_bytes: int = MAX_BYTES, max_age: float = MAX_AGE_SECONDS) -> None:
        self.root = Path(root)
        self.archive_globs: list[tuple[Path, str]] = []  # (folder, glob) of the <id>.txt copies made for the ledger (ledger.py): ChatDirs.output_globs()
        self.max_bytes = max_bytes
        self.max_age = max_age
        self._private: OrderedDict[str, str] = OrderedDict()
        self._private_chars = 0
        self._saves = 0
        self._lock = threading.Lock()
        self.cleanup()

    def save(self, text: str, private: bool = False) -> str:
        ident = secrets.token_urlsafe(18)  # 24 characters, from the URL-safe alphabet
        with self._lock:
            if private:
                self._private[ident] = text
                self._private_chars += len(text)
                while len(self._private) > MEMORY_ENTRIES or (self._private_chars > MEMORY_CHARS and len(self._private) > 1):
                    _, dropped = self._private.popitem(last=False)
                    self._private_chars -= len(dropped)
                return ident
        self.root.mkdir(parents=True, exist_ok=True)
        (self.root / f"{ident}.txt").write_text(text, encoding="utf-8")
        self._saves += 1
        if self._saves % CLEAN_EVERY == 0:
            self.cleanup()
        return ident

    def load(self, ident: str) -> str | None:
        if not valid_id(ident):
            return None
        with self._lock:
            if ident in self._private:
                return self._private[ident]
        try:
            return (self.root / f"{ident}.txt").read_text(encoding="utf-8")
        except OSError:
            pass
        for folder, pattern in self.archive_globs:  # the pool copy is gone (cleanup); a ledger line's copy lives as long as the chat
            for copy in folder.glob(f"{pattern}/{ident}.txt"):  # ident passed valid_id: no path characters
                try:
                    return copy.read_text(encoding="utf-8")
                except OSError:
                    continue
        return None

    def cleanup(self) -> None:
        """Remove old files, then the oldest until the folder fits. Never raises: housekeeping must not stop the store."""
        try:
            files = [(p, p.stat()) for p in self.root.glob("*.txt") if valid_id(p.stem)]
        except OSError:
            return
        now = time.time()
        keep: list[tuple[Path, float, int]] = []
        for path, info in files:
            if now - info.st_mtime > self.max_age:
                path.unlink(missing_ok=True)
            else:
                keep.append((path, info.st_mtime, info.st_size))
        keep.sort(key=lambda item: item[1])
        total = sum(size for _, _, size in keep)
        for path, _, size in keep:
            if total <= self.max_bytes:
                break
            path.unlink(missing_ok=True)
            total -= size


_current: OutputStore | None = None


def configure(store: OutputStore | None) -> None:
    """The store calls this once with its own folder. None forgets it (the next use opens the pool, `ChatDirs.outputs()`)."""
    global _current
    _current = store


def outputs() -> OutputStore:
    global _current
    if _current is None:
        _current = OutputStore(ChatDirs.at(data_dir()).outputs())
    return _current


def _shorten(text: str, limit: int) -> str:
    """Head and tail of a text that is over the limit, with a count of what is between. Text that fits comes back as is."""
    if len(text) <= limit:
        return text
    tail_n = int(limit * (1 - HEAD_SHARE))
    head, tail = text[:limit - tail_n].rstrip(), text[-tail_n:].lstrip()
    return f"{head}\n\n[... {len(text) - len(head) - len(tail)} characters not shown ...]\n\n{tail}"


def clip_with_ref(text: str, limit: int = CHAT_CLIP, private: bool = False) -> str:
    """The text itself when it fits; otherwise head, tail and a pointer to the whole text, which is saved."""
    if len(text) <= limit:
        return text
    return f"{_shorten(text, limit)}\n\n[full text: output_read id={outputs().save(text, private)}]"


def output_read(ident: object, offset: object = 0, length: object = READ_DEFAULT) -> str:
    """The tool the model calls: `length` characters of a saved output from `offset`, with where to go on. Never raises."""
    if not isinstance(ident, str) or not valid_id(ident):
        return "output_read: that is not a valid id. Use the id from a [full text: output_read id=...] line."
    text = outputs().load(ident)
    if text is None:
        return "output_read: no saved output with that id (private results are kept only while Margin runs, and old ones are removed after 30 days). Run the tool again."
    start = max(0, offset) if isinstance(offset, int) and not isinstance(offset, bool) else 0
    size = length if isinstance(length, int) and not isinstance(length, bool) else READ_DEFAULT
    size = max(1, min(size, READ_MAX))
    if start >= len(text):
        return f"output_read: offset {start} is past the end (the text has {len(text)} characters)."
    piece = text[start:start + size]
    end = start + len(piece)
    return piece + (f"\n[more: offset={end} of {len(text)}]" if end < len(text) else "\n[end of text]")


# ---------------------------------------------------------------- email

ATTRIBUTION = re.compile(r"^On .{5,200}wrote:\s*$", re.IGNORECASE)
ATTRIBUTION_START = re.compile(r"^On .{5,200}$", re.IGNORECASE)
ORIGINAL = re.compile(r"^-{2,}\s*(original message|forwarded message)\s*-{2,}\s*$", re.IGNORECASE)
HEADER_FROM = re.compile(r"^(from|van|de|von):\s*\S", re.IGNORECASE)
HEADER_REST = re.compile(r"^(sent|date|subject|to):\s", re.IGNORECASE)
SIGNATURE = re.compile(r"^--\s?$")
MOBILE = re.compile(r"^(sent from my |get outlook for )", re.IGNORECASE)


def _marker(lines: list[str], i: int) -> str | None:
    """What kind of 'older text starts here' line this is: 'message' (a quoted or forwarded message), 'signature', or None."""
    line = lines[i].strip()
    if ORIGINAL.match(line):
        return "message"
    if ATTRIBUTION.match(line) or (ATTRIBUTION_START.match(line) and i + 1 < len(lines) and lines[i + 1].strip().lower() == "wrote:"):
        return "message"
    if HEADER_FROM.match(line) and sum(1 for nxt in lines[i + 1:i + 5] if HEADER_REST.match(nxt.strip())) >= 2:
        return "message"
    if SIGNATURE.match(lines[i].rstrip("\n")) or MOBILE.match(line):
        return "signature"
    return None


def email_latest(text: str, private: bool = False, limit: int = CHAT_CLIP) -> str:
    """The newest message of an email text. History and the signature are saved whole (output_read) and replaced by one line;
    the newest message itself is shortened to `limit` if it is still long, under the same single id. Text with nothing to drop,
    or that is nothing but history, is only clipped."""
    lines = text.split("\n")
    cut = next((i for i in range(len(lines)) if _marker(lines, i) is not None), None)
    if cut is None or not any(line.strip() and not line.lstrip().startswith(">") for line in lines[:cut]):
        return clip_with_ref(text, limit, private)
    dropped = lines[cut:]
    plain = [line.lstrip("> ").rstrip() for line in dropped]
    earlier, last = 0, -9
    for i in range(len(plain)):
        if _marker(plain, i) == "message":
            earlier += i - last > 2  # a header block right under "Original Message" is the same message
            last = i
    kept = _shorten("\n".join(lines[:cut]).rstrip(), limit)
    ident = outputs().save(text, private)
    what = f"{earlier} earlier message{'s' if earlier != 1 else ''} left out" if earlier else "signature left out"
    return f"{kept}\n\n[{what}] [full text: output_read id={ident}]"


# ---------------------------------------------------------------- HTML to text

SKIP = {"script", "style", "noscript", "nav", "header", "footer", "aside", "form", "svg", "iframe", "template", "head"}
BLOCK = {"p", "div", "section", "article", "main", "br", "tr", "table", "ul", "ol", "blockquote", "pre", "figure", "dl", "dt", "dd"}
VOID = {"br", "hr", "img", "input", "meta", "link", "area", "base", "col", "embed", "source", "track", "wbr"}


class Readable(HTMLParser):
    def __init__(self, base: str, links: bool = True) -> None:
        super().__init__(convert_charrefs=True)
        self.base = base
        self.want_links = links
        self.title = ""
        self.parts: list[str] = []
        self.skipping: list[str] = []
        self.in_title = False
        self.links: list[str] = []
        self.href: str | None = None
        self.heading = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "title":
            self.in_title = True
            return
        if self.skipping:
            if tag in SKIP and tag not in VOID:
                self.skipping.append(tag)
            return
        if tag in SKIP:
            if tag not in VOID:
                self.skipping.append(tag)
            return
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self.heading = int(tag[1])
            self.parts.append("\n\n" + "#" * self.heading + " ")
        elif tag == "li":
            self.parts.append("\n- ")
        elif tag in BLOCK:
            self.parts.append("\n")
        elif tag == "a":
            self.href = dict(attrs).get("href") or None

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self.in_title = False
            return
        if self.skipping:
            if tag == self.skipping[-1]:
                self.skipping.pop()
            return
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self.heading = 0
            self.parts.append("\n")
        elif tag in BLOCK:
            self.parts.append("\n")
        elif tag == "a":
            if self.want_links and self.href and len(self.links) < MAX_LINKS and not self.href.startswith(("#", "javascript:", "mailto:")):
                self.links.append(urljoin(self.base, self.href))
                self.parts.append(f" [{self.links[-1]}]")
            self.href = None

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.title += data
        elif not self.skipping:
            self.parts.append(data)

    def result(self) -> tuple[str, str]:
        raw = "".join(self.parts)
        lines = [" ".join(line.split()) for line in raw.split("\n")]
        out: list[str] = []
        for line in lines:
            if line or (out and out[-1]):
                out.append(line)
        return " ".join(self.title.split()), "\n".join(out).strip()


def html_to_text(html: str, base: str = "", links: bool = True) -> tuple[str, str]:
    """(title, readable text). `links` keeps the first MAX_LINKS addresses; email passes False."""
    parser = Readable(base, links)
    parser.feed(html)
    parser.close()
    return parser.result()
