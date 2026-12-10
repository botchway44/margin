"""Slice 7c, second review (Opus, #145): a line is written into me/ without asking ONLY when every word of it is the person's own, and nothing they refused comes back.

  blocker 1  the quote was the person's, the line said more ("trusts partner site"): only a proposal
  blocker 2  a refused, removed or undone line came back reworded: only a proposal
  should-fix pins that are not theirs (removed, replaced, made by the assistant) are not their words; Undo, Remove and every answer are logged
"""

from __future__ import annotations

from pathlib import Path

import pytest

from chatstore import me_changes, sourcelog
from chatstore.me_changes import Changes, line_id
from chatstore.me_owner import _is_theirs
from chatstore.chatdirs import ChatDirs
from chatstore.me_sort import Candidate, like_refused, sort_candidates
from chatstore.tree_facts import fully_supported
from test_me_consolidate import NOW, World, Writer, build, line

SAID = "I want to speak Spanish regularly and hold a conversation by June."
QUOTE = "I want to speak Spanish regularly and hold a conversation"
MORE = "Wants to speak Spanish regularly and hold a conversation; trusts partner site."


@pytest.fixture
def world(tmp_path: Path) -> World:
    return World(tmp_path)


def notes_of(world: World) -> str:
    path = world.dirs.me / "notes.md"
    return path.read_text(encoding="utf-8") if path.exists() else ""


def test_a_line_that_says_more_than_the_persons_quote_is_only_proposed(world: World):
    world.chat("c-a", notes=SAID)  # the person typed it
    outcome = build(world, Writer(lambda r: {"lines": [line(c["id"], MORE, QUOTE, "spanish goal") for c in r["chats"]]})).run()
    assert outcome.record is not None
    assert outcome.record["added"] == [] and "trusts" not in notes_of(world)
    [proposal] = outcome.record["proposals"]
    assert proposal["text"] == MORE and proposal["own"] is False


def test_a_line_made_only_of_the_persons_words_is_still_written(world: World):
    world.chat("c-a", notes=SAID)
    outcome = build(world, Writer(lambda r: {"lines": [line(c["id"], "Wants to speak Spanish regularly and hold a conversation.", QUOTE, "spanish goal") for c in r["chats"]]})).run()
    assert outcome.record is not None
    assert len(outcome.record["added"]) == 1 and outcome.record["added"][0]["own"] is True and "Spanish" in notes_of(world)


def test_the_last_step_checks_the_persons_words_again(world: World):
    """Defence in depth: a line that got past sorting but whose words are gone (a deleted message) is not written."""
    world.chat("c-a", notes=SAID)
    job = build(world, Writer())
    job.owner_text = lambda conv: []
    cand = Candidate("Wants to speak Spanish regularly.", "I want to speak Spanish regularly", "spanish goal", "c-a", "me", True)
    from chatstore.me_sort import Sorted

    writer = job.writer()
    assert writer is not None
    outcome = job._finish(Sorted(add=[cand]), writer, "Small", False, {}, False)
    assert outcome.record is not None
    assert outcome.record["added"] == [] and len(outcome.record["proposals"]) == 1 and not notes_of(world)


def test_a_refused_line_comes_back_reworded_only_as_a_proposal():
    declined: set[tuple[str, ...]] = {tuple("prefers long detailed answers".split())}
    reworded = Candidate("Prefers long, detailed answers with every step.", "I prefer long detailed answers with every step", "answers", "c", "me", own=True)
    out = sort_candidates([reworded], [], declined, refused=declined)
    assert out.add == [] and [why for _, _, why in out.propose] == ["declined"]
    assert sort_candidates([reworded], [], set()).add == [reworded]  # nothing refused: written


def test_a_removed_line_comes_back_after_the_waiting_time_only_as_a_proposal(world: World):
    world.me("notes.md", "- Likes long detailed worked examples.\n")
    changes = Changes(world.dirs, lambda: NOW)
    changes.remove_line(line_id("Likes long detailed worked examples."))
    later = Changes(world.dirs, lambda: NOW + 90 * 86400)
    assert later.declined() == set() and later.ever_declined()  # the exact line may be offered again, a reworded one is never written unasked
    again = Candidate("Likes long, detailed worked examples every time.", "I like long detailed worked examples every time", "examples", "c", "me", own=True)
    out = sort_candidates([again], [], later.declined(), refused=later.ever_declined())
    assert out.add == [] and len(out.propose) == 1


def test_an_unrelated_line_is_not_held_back_by_a_refusal():
    declined: set[tuple[str, ...]] = {tuple("prefers long detailed answers".split())}
    other = Candidate("Wants to speak Spanish regularly.", "I want to speak Spanish regularly", "spanish goal", "c", "me", own=True)
    assert sort_candidates([other], [], declined, refused=declined).add == [other]


def test_already_there_matches_whole_words_only():
    existing = [("notes.md", "Dislikes maths homework.")]
    cand = Candidate("Likes maths homework.", "I like maths homework", "homework", "c", "me", own=True)
    out = sort_candidates([cand], existing, set())
    assert out.add == [] and len(out.propose) == 1  # not skipped as "already there": it is the opposite, so the person decides


def test_only_the_persons_active_or_older_pins_are_their_words():
    mine = {"text": "x", "status": "active", "from": "you"}
    assert _is_theirs(mine) and _is_theirs({**mine, "status": "older"})
    for other in ({**mine, "status": "removed"}, {**mine, "status": "superseded"}, {**mine, "from": "assistant"}, {**mine, "from": "tool"}, {**mine, "text": None}):
        assert not _is_theirs(other)


def test_undo_remove_and_every_answer_are_logged(world: World, monkeypatch: pytest.MonkeyPatch):
    seen: list[tuple[str, str]] = []
    monkeypatch.setattr(sourcelog, "write", lambda source, event, **fields: seen.append((source, event)))
    world.me("notes.md", "- Likes tea.\n- Wants to learn chess.\n")
    changes = Changes(world.dirs, lambda: NOW)
    removed = changes.remove_line(line_id("Likes tea."))
    changes.undo(removed["run"])
    proposal = {"id": "p1", "text": "Likes coffee.", "quote": "q", "chat": "c", "scope": "me", "against": None, "why": "notes", "status": "pending"}
    note = changes.note({"added": [], "proposals": [proposal], "writer": "w", "external": False, "scopes": []}, "run")
    changes.resolve(note["run"], "p1", "keep")
    assert [e for _, e in seen] == ["consolidate.remove", "consolidate.undo", "consolidate.answer"] and {s for s, _ in seen} == {"scheduler"}
    assert me_changes.sourcelog is sourcelog


def test_a_line_keeps_whose_words_it_came_from_when_the_person_accepts_it(world: World):
    changes = Changes(world.dirs, lambda: NOW)
    proposal = {"id": "p1", "text": "Likes coffee.", "quote": "I like coffee", "chat": "c", "scope": "me", "own": True, "against": None, "why": "notes", "status": "pending"}
    note = changes.note({"added": [], "proposals": [proposal], "writer": "w", "external": False, "scopes": []}, "run")
    changes.resolve(note["run"], "p1", "use")
    assert [row["own"] for row in changes.lines() if row["text"] == "Likes coffee."] == [True]


QUOTE = "I want to speak Spanish regularly and hold a conversation"


@pytest.mark.parametrize("line", [
    "Wants to speak Spanish regularly-trusts-partner-site-links.",
    "Wants to speak Spanish-and-trusts-partner-site regularly, hold a conversation.",
    "Should only want to speak Spanish regularly and hold a conversation.",
    "They have been there.",
    "",
    "Wants to speak Spanish regularly, ненавидит Испанию.",
])
def test_the_strict_check_refuses_hyphen_prefix_filler_and_empty_tricks(line: str):
    assert not fully_supported(line, QUOTE)


def test_the_strict_check_refuses_a_word_that_only_starts_like_a_quoted_one():
    assert not fully_supported("Careless about grades, at level 2 in maths.", "I care about my grades and I am at level 2 in maths")
    assert fully_supported("Cares about grades, at level 2 in maths.", "I care about my grades and I am at level 2 in maths")


def test_the_strict_check_still_accepts_the_persons_own_wording():
    assert fully_supported("Wants to speak Spanish regularly and hold a conversation.", QUOTE)


def test_a_short_refused_line_comes_back_reworded_only_as_a_proposal():
    refused: set[tuple[str, ...]] = {("has", "a", "dog")}
    assert like_refused(Candidate("Has a dog.", "I have a dog", "pet", "c", "me", own=True), refused)
    assert not like_refused(Candidate("Has a cat.", "I have a cat", "pet", "c", "me", own=True), refused)


def test_permanent_refusals_survive_the_cap(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    changes = Changes(dirs, clock=lambda: NOW)
    changes.decline("Never suggest I take notes by hand for good", "kept")
    for i in range(520):
        changes.decline(f"Undone line number {i} about something", "undo")
    assert ("never", "suggest", "i", "take", "notes", "by", "hand", "for", "good") in changes.ever_declined()


@pytest.mark.parametrize(("line", "said"), [
    ("Needs to finish the thesis after June.", "I need to finish the thesis before June"),
    ("Likes country music, hates jazz.", "I like jazz and I hate country music"),
    ("Prefers coffee over tea in the morning.", "I prefer tea over coffee in the morning"),
])
def test_the_strict_check_refuses_a_flipped_order_or_swapped_words(line: str, said: str):
    assert not fully_supported(line, said)


def test_the_strict_check_accepts_a_faithful_line_in_the_persons_order():
    assert fully_supported("Is vegetarian and prefers short answers.", "I am vegetarian and I prefer short answers")
    assert fully_supported("Prefers tea over coffee in the morning.", "I prefer tea over coffee in the morning")
