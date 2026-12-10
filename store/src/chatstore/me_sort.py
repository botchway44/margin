"""Sorting what the consolidation writer answered (me_consolidate.py): what is written, what is only proposed, what is skipped.

Only a line that is the person's own words, in a loose chat, about nothing already in me/ and like nothing they refused, removed or undid is written without asking.
Everything else a writer says is a PROPOSAL the person accepts or declines."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field

from .autopin_rules import key_tokens
from .limits import CONSOLIDATE_MAX_ADDED, CONSOLIDATE_MAX_PROPOSED
from .me_changes import line_of
from .pins import fold_words
from .tree_facts import STOP


@dataclass
class Candidate:
    text: str
    quote: str
    key: str
    chat: str
    scope: str
    own: bool = False  # the quote is in the person's own messages (or pins) of that chat: the only way a line is written without asking


@dataclass
class Sorted:
    add: list[Candidate] = field(default_factory=list)
    propose: list[tuple[Candidate, dict | None, str]] = field(default_factory=list)  # (line, the existing line it clashes with or None, why)


def _same_word(a: str, b: str) -> bool:
    return a == b or (len(a) >= 4 and len(b) >= 4 and (a.startswith(b) or b.startswith(a)))


def about_topic(key: str, line: str) -> bool:
    """Is this existing line about the same topic as the key (every word of the topic is a word of the line, or its start)?"""
    topic = key_tokens(key.replace("-", " "))
    words = fold_words(line)
    return bool(topic) and all(any(_same_word(t, w) for w in words) for t in topic)


def existing_lines(texts: dict[str, str]) -> list[tuple[str, str]]:
    return [(name, line) for name, text in texts.items() for row in text.split("\n") if (line := line_of(row))]


def _stem(word: str) -> str:
    """The word without a trailing ing / ed / s (never leaving under three letters), so "owns" and "own" are one word."""
    for end in ("ing", "ed", "s"):
        if word.endswith(end) and len(word) - len(end) >= 3:
            return word[: -len(end)]
    return word


def content_words(text: str) -> frozenset[str]:
    """The words that carry the meaning of a line: three letters or more, not a filler word or a number, without a verb ending (and a silent final "e", so "like",
    "likes" and "liked" are one word) and cut to their first five letters so "learn", "learns" and "learning" are one word."""
    out: set[str] = set()
    for w in fold_words(text):
        stem = _stem(w)
        if len(w) >= 3 and w not in STOP and stem not in STOP and not w.isdigit():
            out.add((stem[:-1] if stem.endswith("e") and len(stem) > 3 else stem)[:5])
    return frozenset(out)


def overlapping(cand: Candidate, line: str) -> bool:
    """Do this existing line and the candidate talk about the same thing (two or more meaningful words in common) without being the same sentence? Decided by words, not
    by the writer's topic key, so a writer that names the topic differently still cannot slip a clash past."""
    return len(content_words(cand.text + " " + cand.quote) & content_words(line)) >= 2


@dataclass
class Budget:
    """What one RUN may still add and propose, across every scope (the caps are per run, not per scope)."""

    add: int = CONSOLIDATE_MAX_ADDED
    propose: int = CONSOLIDATE_MAX_PROPOSED


def like_refused(cand: Candidate, refused: Iterable[tuple[str, ...]]) -> bool:
    """Does this line say what the person refused, removed or undid, even in other words? Judged by overlap (two meaningful words, or every one of a short line's), never
    by an exact match, so a reworded line cannot come back. Whatever the age of the refusal."""
    mine = content_words(cand.text + " " + cand.quote)
    for words in refused:
        theirs = content_words(" ".join(words))
        if not theirs:  # a short line ("Has a dog") has no word of four letters: judge it by all its words
            small = frozenset(w for w in words if len(w) >= 3 and w not in STOP)
            if small and small <= {w for w in fold_words(cand.text + " " + cand.quote)}:
                return True
            continue
        if len(mine & theirs) >= min(2, len(theirs)):
            return True
    return False


def sort_candidates(found: list[Candidate], existing: list[tuple[str, str]], declined: set[tuple[str, ...]], budget: Budget | None = None,
                    refused: Iterable[tuple[str, ...]] = ()) -> Sorted:
    """Skip what is already in me/ or was refused word for word (`declined`: the lines not to offer now). Add only a line that is the person's own words, in a loose chat,
    about nothing already in me/ and like nothing in `refused` (every line the person ever refused, removed or undid). PROPOSE every other one, so the person decides: a line
    from a project, a line only the notes (written by the chat's model) vouch for, a line that overlaps something already in me/, and a line like one they refused."""
    refused = list(refused)
    budget = budget or Budget()
    out = Sorted()
    seen_topics: list[str] = []
    for cand in found:
        words = fold_words(cand.text)
        if not words or words in declined or any(c.text.casefold() == cand.text.casefold() for c in out.add) or any(c.text.casefold() == cand.text.casefold() for c, _, _ in out.propose):
            continue
        joined = " ".join(words)
        if any(f" {joined} " in f" {' '.join(fold_words(line))} " for _, line in existing):
            continue  # already there (whole words: "likes maths homework" is not in "dislikes maths homework")
        clash = next(((name, line) for name, line in existing if about_topic(cand.key, line) or overlapping(cand, line)), None)
        again = like_refused(cand, refused)
        if clash is not None or again or not cand.own:
            if budget.propose > 0:
                budget.propose -= 1
                why = "differs" if clash is not None else "declined" if again else ("project" if cand.scope != "me" else "notes")
                out.propose.append((cand, {"file": clash[0], "line": clash[1]} if clash is not None else None, why))
            continue
        if any(key_tokens(cand.key.replace("-", " ")) == key_tokens(k.replace("-", " ")) for k in seen_topics):
            continue  # two new lines about one topic in one run: the first stays, the other is not guessed at
        if budget.add > 0:
            budget.add -= 1
            out.add.append(cand)
            seen_topics.append(cand.key)
    return out


