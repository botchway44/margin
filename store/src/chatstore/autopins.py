"""Automatic pins from CODE RULES (docs/plans/pins.md sections 6 and 7, slice P4): after a reply, the app sends the turn (the person's message, the tool
calls and results, the reply) to `POST /api/pins/observe`; this module decides what, if anything, is worth keeping and makes the pins THROUGH PinStore.add
(the store is the only writer; the add route stays hand-only).

  who is read     the person's own sentences (autopin_rules.py), and the TOKENS the actions ledger extracts from tool results (a code, a path, an address,
                  a version, a count) plus the path of a successful write call. Tool text is never read for sentences, never copied (a tool pin's quote is the token
                  alone, so no free tool text is stored either), never relabelled.
  what is pinned  a user sentence word for word (it passes pins.verify_auto: its quote is really in the person's message, its numbers and its negations match),
                  a correction that matches an active pin's topic (the old pin is replaced and kept as history; a hand pin is never replaced, the line says
                  "differs from your pin"), an error code of a failed call and a saved file (always), any other ledger token only when the reply repeats it.
  how many        at most PIN_AUTO_PER_REPLY per reply; the caps and the move of the oldest unedited auto pin to Older pins are PinStore's (15 of 30 places,
                  3,000 of 6,000 characters); a pin the person undid, or one that was moved to Older pins, is not offered again.
  never           a private tool's output (privacy.py: the ledger gives it no tokens), a private chat (`Margin.notebookPrivateChats`), a chat whose switch
                  is off (`Margin.pinAutoOffChats`), a web page (hand pins only).
"""

from __future__ import annotations

import hashlib
import json
import re
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Protocol

from . import sourcelog
from .autopin_masked import masked_for_pin
from .autopin_rules import asks, asks_about_text, is_correction, is_error_code, is_address, is_hex_id, is_location, key_of, path_ok, prose_like, same_topic, sentences_of, states_a_rule, token_ok, tool_text
from .chat_locks import ChatLocks
from .chatdirs import check_id
from .ledger import build_ledger
from .mask_sensitive import mask_sensitive
from .limits import PIN_AUTO_MAX_MESSAGES, PIN_AUTO_OFF_MAX, PIN_AUTO_PER_REPLY, PIN_AUTO_TEXT_CHARS, PIN_ID_CHARS, PIN_OBSERVER_MIN_WORDS, PIN_QUOTE_CHARS
from .notebook import PRIVATE_PREF
from .pin_observer import PinObserver, Proposal
from .pins import BadPin, PinsFull, PinStore, fold_words, verify_auto
from .pins_file import clean_ref
from .privacy import is_private
from .tree_facts import norm

OFF_PREF = "Margin.pinAutoOffChats"  # prefs key: a JSON list of chat ids whose "pin as we go" switch is off (on is the default)
WRITE_TOOLS = frozenset({"write_file", "edit_file"})
PROGRAM_TOOLS = frozenset({"exec_shell_command", "background_task", "run_javascript"})  # what a program printed: a FILE PATH in it may be pinned when the reply repeats it. Any other tool (a page, a file, a search) brings words from outside: a path from it is pinned only if the person said it too. An address is pinned only if the person named it, from any tool


class PrefsLike(Protocol):
    def all(self) -> dict[str, str]: ...
    def set(self, key: str, value: str | None) -> None: ...


@dataclass
class Candidate:
    text: str
    quote: str
    source: str  # the pin's `from`: you | tool
    ref: dict | None
    key: str | None
    tool: str | None = None
    correction: bool = False
    fixes: bool = False  # the sentence corrects something (even if it also states a rule): an undo tombstone on its topic does not stop it
    differs: list[str] = field(default_factory=list)
    origin: str = "auto-rule"  # auto-rule | auto-model | auto-external


def _text_of(content: object) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(str(part.get("text", "")) for part in content if isinstance(part, dict) and part.get("type") == "text")
    return ""


def _ref(msg: object) -> dict | None:
    if not isinstance(msg, str) or not msg or len(msg) > PIN_ID_CHARS:
        return None
    return clean_ref({"msg": msg})


def _msg_key(message: dict) -> str:
    """A stable name for one message: its id, or (a message that has none) a hash of its words and its timestamp. The app sends only the latest turn, so the
    person's message is always first in the list: a place in the list would tell no two turns apart, the time does."""
    mid = message.get("id")
    if isinstance(mid, str) and mid:
        return mid
    body = f"{message.get('role')}\n{message.get('timestamp')}\n{_text_of(message.get('content'))}"
    return f"h{hashlib.sha1(body.encode()).hexdigest()[:20]}"


def _turn(messages: list[dict]) -> tuple[list[dict], list[str]]:
    """The latest turn: the person's last real message and everything after it, and the stable key of each message in it. A turn longer than PIN_AUTO_MAX_MESSAGES
    keeps the person's message and the NEWEST messages (the reply is at the end, and a token is only pinned when the reply repeats it)."""
    last = max((i for i, m in enumerate(messages) if m.get("role") == "user" and not m.get("synthetic")), default=-1)
    rows = [(m, _msg_key(m)) for i, m in enumerate(messages) if i >= last] if last >= 0 else []
    rows = rows if len(rows) <= PIN_AUTO_MAX_MESSAGES else [rows[0], *rows[-(PIN_AUTO_MAX_MESSAGES - 1):]]
    return [m for m, _ in rows], [k for _, k in rows]


class AutoPins:
    def __init__(self, pins: PinStore, prefs: PrefsLike | None = None, private: Callable[[str], bool] = is_private, observer: PinObserver | None = None) -> None:
        self.pins = pins
        self.observer = observer  # the small-model observer (pin_observer.py): asked only when the rules found nothing
        self.prefs = prefs
        self.private = private
        self._lock = threading.Lock()  # the switch and the small tables below
        self._observing = ChatLocks()  # ONE reply of a chat is read at a time (the "seen" check, the budget and the adds are one step); other chats are read at the same time
        self._off: set[str] = set()  # used when there is no prefs file
        self._good: dict[str, set[str]] = {}  # the last good value of each list in the prefs: a damaged value never turns a private chat public
        self._seen: dict[str, tuple[str, str]] = {}  # a chat -> (the person's message id, the last message id) last observed: the same reply is read once
        self._asked: dict[tuple[str, str], bool] = {}  # (chat, the person's message id) the model observer was asked about: ONE call per message, a regenerated reply asks no more
        self._made: dict[tuple[str, str], int] = {}  # (chat, the person's message id) -> pins made for it, undone ones included: a regenerated reply adds no more

    # ---- the switch and the private list

    def _listed(self, key: str) -> set[str]:
        if self.prefs is None:
            return set(self._off) if key == OFF_PREF else set()
        try:
            listed = json.loads(self.prefs.all().get(key, "[]"))
        except ValueError:
            return set(self._good.get(key, set()))
        if not isinstance(listed, list):
            return set(self._good.get(key, set()))
        self._good[key] = {c for c in listed if isinstance(c, str)}
        return set(self._good[key])

    def is_on(self, conv: object) -> bool:
        return check_id(conv) not in self._listed(OFF_PREF)

    def set_on(self, conv: object, on: bool) -> bool:
        conv = check_id(conv)
        with self._lock:
            off = self._listed(OFF_PREF)
            if not on and conv not in off and len(off) >= PIN_AUTO_OFF_MAX:
                raise BadPin(f"Pinning is already turned off in {PIN_AUTO_OFF_MAX} chats. Turn it back on in one of them first.")  # never forget a chat: that would turn pinning ON again unasked
            off = off - {conv} if on else off | {conv}
            if self.prefs is None:
                self._off = off
            else:
                self.prefs.set(OFF_PREF, json.dumps(sorted(off)))
        return on

    # ---- the rules

    def _user_candidates(self, turn: list[dict], active: list[dict], blocked: set[str]) -> list[Candidate]:
        message = next((m for m in turn if m.get("role") == "user"), None)
        if message is None:
            return []
        body = _text_of(message.get("content"))
        masked_all = [mask_sensitive(s) for s in sentences_of(body)]  # a secret value is hidden (sentence by sentence) before anything is read: the pin, its quote and the check use the masked words
        said = "\n".join(masked_all)
        parts, whole = [("user", said)], norm(said)
        found: list[Candidate] = []
        for masked in masked_all:
            kept = masked_for_pin(masked)
            if kept is None:
                continue
            sentence, basis = kept  # basis: the part that is left once a hidden value's clause is taken out (all of it when nothing was hidden)
            rule, fix = states_a_rule(basis), is_correction(basis)
            if not (rule or fix):
                continue
            key = key_of(basis)
            old = next((p for p in active if key and (p["key"] or key_of(p["text"])) == key), None)  # replaced only on the SAME topic word for word; a looser match is only a note
            if fix and not rule and old is None and not (key and key in blocked):
                continue  # a correction of something nothing was pinned about (or about a topic the person undid: that is the new value they mean)
            quote = sentence if len(sentence) >= 20 else whole  # a very short sentence is quoted inside its whole (short) message
            checked = verify_auto({"text": sentence, "quote": quote[:PIN_QUOTE_CHARS], "key": key}, parts, whole, ("user",))
            if checked is None or checked["text"] != sentence or len(sentence) > PIN_AUTO_TEXT_CHARS:
                continue
            if old is not None and old["kind"] == "auto" and old["key"]:
                key = old["key"]  # the same key, so the store replaces the old pin
            differs = [p["text"] for p in active if p["kind"] == "hand" and key and same_topic(key, p["key"] or key_of(p["text"]))]
            found.append(Candidate(sentence, checked["quote"], "you", _ref(message.get("id")), key, correction=fix and not rule, fixes=fix, differs=differs))
        return found

    def _tool_candidates(self, turn: list[dict]) -> list[Candidate]:
        by_id = {m.get("id"): m for m in turn if isinstance(m.get("id"), str)}
        final = norm(" ".join(_text_of(m.get("content")) for m in turn if m.get("role") == "assistant" and not m.get("toolCalls")))
        said = norm(_text_of(next((m for m in turn if m.get("role") == "user"), {}).get("content")))
        found: dict[str, list[Candidate]] = {"error": [], "saved": [], "value": []}
        for entry in build_ledger(turn, self.private, 1, lambda _: None):
            if entry["private"]:
                continue
            tool, ref = entry["tool"], _ref(entry["msg"])
            answer = _text_of(by_id.get(entry["msg"], {}).get("content"))
            if tool in WRITE_TOOLS:
                path = entry["args"]
                if entry["ok"] and entry["msg"] and path_ok(path):
                    found["saved"].append(Candidate(f"Saved {path}", path, "tool", ref, f"file:{path}".casefold(), tool))
                continue
            errors = 0
            addresses = [t for t in entry["facts"] if t.startswith(("http://", "https://"))]
            for token in entry["facts"]:
                if not token_ok(token) or token not in answer:
                    continue
                if not token.startswith(("http://", "https://")) and any(token in url for url in addresses):
                    continue  # a path cut out of an address in the same result is part of that address
                if is_address(token) and token not in said:
                    continue  # an address is pinned only when the person named it, whichever tool printed it (a page can print any address)
                if is_location(token) and not is_address(token) and (tool not in PROGRAM_TOOLS and token not in said or tool in PROGRAM_TOOLS and prose_like(token, True)):
                    continue  # a path a page, a file or a search brought: only when the person named it too; a program's own path must not read like a sentence
                if is_hex_id(token) and not re.search(rf"commit\s+(?:[0-9a-f]+\s+)?{re.escape(token)}", answer, re.I):
                    continue  # a short hex string is a commit id only beside the word commit
                code = not entry["ok"] and is_error_code(token) and errors < 1
                if not code and token not in final:
                    continue  # any other value is pinned only when the reply repeats it to the person
                errors += code
                key = f"{'error' if code else 'value'}:{token}".casefold()
                found["error" if code else "value"].append(Candidate(tool_text(token, tool, code), token, "tool", ref, key if len(key) <= 80 else None, tool))
        return [*found["error"], *found["saved"], *found["value"]]

    # ---- one reply

    def observe(self, conv: object, raw: object) -> dict:
        """Read the latest turn of `raw` (the chat's messages) and pin what the rules find. Never raises for ordinary text; BadPin for a request that is not
        a list of messages, BadChatId for a bad chat id, PinsUnreadable when the pins file cannot be used safely (the route says so)."""
        conv = check_id(conv)
        if not isinstance(raw, list):
            raise BadPin("Send the chat's messages as a list.")
        none = {"made": [], "movedToOlder": 0, "full": [], "skipped": None}
        if not self.is_on(conv):
            return {**none, "skipped": "off", "pins": self.pins.read(conv)}
        if conv in self._listed(PRIVATE_PREF):
            return {**none, "skipped": "private", "pins": self.pins.read(conv)}
        turn, keys = _turn([m for m in raw if isinstance(m, dict)])
        if not any(m.get("role") == "assistant" for m in turn):
            return {**none, "skipped": "no-reply", "pins": self.pins.read(conv)}
        mark = (keys[0], keys[-1])
        user_id = keys[0]
        with self._observing.hold(conv):  # one reply at a time, from the "seen" check to the last add: five parallel calls on one turn make at most two pins
            with self._lock:
                if self._seen.get(conv) == mark:
                    return {**none, "skipped": "seen", "pins": self.pins.read(conv)}
            view = self.pins.read(conv)
            active = view["pins"]
            spent = self._spent(conv, user_id, view)
            cands = [*self._user_candidates(turn, active, self.pins.blocked_keys(conv)), *self._tool_candidates(turn)]
            out = self._add_all(conv, cands, view, spent, user_id)
            ask = self._question(conv, user_id, turn) if not cands and spent < PIN_AUTO_PER_REPLY else None
            if ask is None:
                return self._finish(conv, mark, user_id, spent, out)
        # the model observer runs OUTSIDE the lock (it may wait for a quiet moment): the rules found nothing for this reply, and this is the one call it gets
        proposal = ask.observer.propose(ask.sentences, lambda: self._chat_ok(conv))
        with self._observing.hold(conv):
            if proposal is not None and not self._chat_ok(conv):
                proposal = None  # made private or switched off while the model was answering: nothing is pinned
            view = self.pins.read(conv)
            spent = self._spent(conv, user_id, view)
            cands = self._model_candidates(proposal, ask, view["pins"]) if proposal is not None and spent < PIN_AUTO_PER_REPLY else []
            out = self._add_all(conv, cands, view, spent, user_id)
            return self._finish(conv, mark, user_id, spent, out)

    def _chat_ok(self, conv: str) -> bool:
        """May this chat still be read? Its switch is on and it is not on the private list (asked again at the last moment before text leaves, and before a pin is added)."""
        return self.is_on(conv) and conv not in self._listed(PRIVATE_PREF)

    def _spent(self, conv: str, user_id: str, view: dict) -> int:
        from_this = sum(1 for p in [*view["pins"], *view["older"]] if p["kind"] == "auto" and (p["ref"] or {}).get("msg") == user_id)
        with self._lock:
            made = self._made.get((conv, user_id), 0)
        return max(made, from_this + self.pins.undone_for(conv, user_id), self.pins.spent_for(conv, user_id))  # the saved count is the one that survives a restart, an Undo and a tidied history; a regenerated reply to the same message adds nothing past the budget, even after an Undo and a restart

    def _add_all(self, conv: str, cands: list[Candidate], view: dict, spent: int, user_id: str) -> dict:
        active, older = view["pins"], [fold_words(p["text"]) for p in view["older"]]
        out: dict = {"made": [], "movedToOlder": 0, "full": [], "skipped": None, "external": None}
        for cand in cands:
            if spent + len(out["made"]) >= PIN_AUTO_PER_REPLY:
                break
            if fold_words(cand.text) in older:
                continue  # it was pinned, then made room for a newer pin: not offered again
            spec = {"text": cand.text, "kind": "auto", "origin": cand.origin, "from": cand.source, "tool": cand.tool, "quote": cand.quote, "ref": cand.ref, "key": cand.key}
            try:
                result = self.pins.add(conv, spec, reply=user_id, correction=cand.fixes or (cand.source == "you" and cand.origin == "auto-rule"))  # the person's own sentence on a topic: a new VALUE for an undone topic is let through
            except PinsFull:
                out["full"].append(cand.text)
                continue
            except BadPin:
                continue  # a sentence the store will not keep (an invisible character, too long): nothing is pinned
            if result["outcome"] != "added":
                continue  # the same words are already pinned, or the person undid this one before
            old = {p["id"]: p["text"] for p in active}
            out["made"].append({"pin": result["pin"], "replaces": [old[i] for i in result["supersededIds"] if i in old], "differsFrom": cand.differs})
            out["movedToOlder"] += len(result["movedToOlder"])
        return out

    def _finish(self, conv: str, mark: tuple[str, str], user_id: str, spent: int, out: dict) -> dict:
        with self._lock:
            self._seen[conv] = mark  # recorded once the reply was read, so a failed read is tried again (a slow older read finishing after a newer one overwrites this with the older mark: the newer turn is then read once more, which the budget and the duplicate check make harmless)
            self._made[(conv, user_id)] = spent + len(out["made"])
            while len(self._made) > 500:
                del self._made[next(iter(self._made))]
        sourcelog.write("pins", "auto.observe", conv=conv, made=len(out["made"]), full=len(out["full"]), moved=out["movedToOlder"], model=bool(out["made"] and out["made"][0]["pin"]["origin"] != "auto-rule"))
        return {**out, "pins": self.pins.read(conv)}

    # ---- the model observer (slice P7): the same gates as the rules, and then its own

    def _question(self, conv: str, user_id: str, turn: list[dict]) -> "Ask | None":
        """What the observer may be shown for this reply, or None when it must not be asked: no observer, asked about this message already, the person's message is
        pasted text, a task about a text or too short, or there is no reply. ONLY the person's own sentences are ever sent, and only those that are not a question and do
        not look like a secret; the assistant's words, tool calls and tool results are never sent."""
        if self.observer is None or not any(m.get("role") == "assistant" and not m.get("toolCalls") for m in turn):
            return None
        body = _text_of(next((m for m in turn if m.get("role") == "user"), {}).get("content"))
        said = [mask_sensitive(s) for s in sentences_of(body)]  # only masked words can be shown
        sentences = [] if any(asks_about_text(s) for s in said) else [kept[0] for s in said if (kept := masked_for_pin(s)) is not None and not asks(kept[0])]
        if len(" ".join(sentences).split()) < PIN_OBSERVER_MIN_WORDS:
            return None
        with self._lock:
            if self._asked.get((conv, user_id)):
                return None
            self._asked[(conv, user_id)] = True
            while len(self._asked) > 500:
                del self._asked[next(iter(self._asked))]
        return Ask(self.observer, sentences, user_id, turn[0].get("id"))

    def _model_candidates(self, proposal: Proposal, ask: "Ask", active: list[dict]) -> list[Candidate]:
        """The model's answer is DATA, and only its QUOTE is trusted: it must really be inside ONE of the person's sentences (pins.verify_auto, sources limited to the person).
        The pin's words are then the person's own whole sentence, never the model's wording: the model's text is only checked (every word of it must be a word of that
        sentence, so it cannot carry an instruction the person never wrote), and its key is ignored (a key decides what a pin replaces: the code makes it)."""
        parts = [("user", s) for s in proposal.sent]
        whole = norm(" ".join(text for _, text in parts))
        quote = norm(proposal.raw["quote"])
        sentence = next((s for s in proposal.sent if quote in norm(s)), None)
        if sentence is None or not _words(proposal.raw["text"]) <= _words(sentence):
            return []
        text = sentence if len(sentence) <= PIN_AUTO_TEXT_CHARS else quote
        checked = verify_auto({"text": text, "quote": text, "key": None}, parts, whole, ("user",))  # the pin's words are the sentence, so its quote is that sentence
        if checked is None or checked["text"] != text or not self_masked(text) or not self_masked(checked["quote"]) or asks(text) or asks(checked["quote"]):
            return []
        key = key_of(text)
        old = next((p for p in active if key and (p["key"] or key_of(p["text"])) == key), None)
        if old is not None and old["kind"] == "auto" and old["key"]:
            key = old["key"]
        differs = [p["text"] for p in active if p["kind"] == "hand" and key and same_topic(key, p["key"] or key_of(p["text"]))]
        return [Candidate(text, checked["quote"], "you", _ref(ask.msg_id), key, differs=differs, origin=proposal.origin)]


def self_masked(text: str) -> bool:
    """Is this text already in its masked form and still pinnable (a model may hand back anything)?"""
    kept = masked_for_pin(text)
    return kept is not None and kept[0] == text


def _words(text: str) -> set[str]:
    return set(re.findall(r"[\w']+", text.casefold()))


@dataclass
class Ask:
    observer: PinObserver
    sentences: list[str]  # the person's clean sentences: what propose() may show a writer
    user_id: str  # the stable key of the person's message (its id, or a hash for a message with none)
    msg_id: object  # the message's own id, or None: only a real id is ever a pin's link back
