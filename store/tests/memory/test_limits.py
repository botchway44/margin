"""Slice 3b (docs/plans/memory-v2.md section 7.1): every limit is one constant in limits.py and has a test at its boundary."""

import os
import time
from pathlib import Path

from chatstore import digest, limits
from chatstore.chatdirs import ChatDirs
from chatstore.digest import OutputStore
from chatstore.episodes import _index_for, save_episode, search_episodes
from chatstore.ledger import LedgerEntry, copy_outputs
from chatstore.memory import load_memory
from chatstore.notebook import _clip
from chatstore.notebook_resume import build_resume

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"


def test_the_numbers_are_the_ones_in_section_7_1():
    assert limits.NOTES_SHARE == 0.12 and limits.NOTES_ME_SHARE == 1 / 3
    assert limits.RESUME_ANSWER_CHARS == 1500 and limits.RESUME_MAX_CHARS == 6000
    assert limits.MESSAGE_CHARS == 100_000 and limits.EPISODE_MAX_BYTES == 5_000_000 and limits.EPISODE_INDEX_CHARS == 60_000
    assert limits.OUTPUT_MAX_AGE_SECONDS == 30 * 24 * 3600 and limits.OUTPUT_POOL_MAX_BYTES == 500 * 1024 * 1024
    assert limits.OUTPUT_COPY_MAX_BYTES == 1_000_000 and limits.OUTPUT_COPY_CHAT_MAX_BYTES == 100_000_000


# ---- notes budget: 12% of the window, one third me/, two thirds the chat

def _budget_chars(window: int) -> tuple[int, int]:
    total = window * limits.NOTES_SHARE * limits.CHARS_PER_TOKEN
    return int(total * limits.NOTES_ME_SHARE), int(total * (1 - limits.NOTES_ME_SHARE))


def _notes(tmp_path: Path, me_chars: int, chat_chars: int) -> ChatDirs:
    dirs = ChatDirs.at(tmp_path)
    dirs.me.mkdir(parents=True)
    (dirs.me / "rules.md").write_text("m" * me_chars)
    chat = dirs.chat(CONV)
    chat.mkdir(parents=True, exist_ok=True)
    (chat / "progress.md").write_text("c" * chat_chars)
    return dirs


def test_notes_exactly_at_the_budget_are_not_cut(tmp_path: Path):
    me_cap, chat_cap = _budget_chars(32768)
    text, _ = load_memory(_notes(tmp_path, me_cap, chat_cap), CONV, window_tokens=32768)
    assert "m" * me_cap in text and "c" * chat_cap in text and "tidy" not in text.lower()


def test_one_character_over_cuts_with_tidy_message_and_a_full_copy(tmp_path: Path):
    me_cap, chat_cap = _budget_chars(32768)
    dirs = _notes(tmp_path, me_cap, chat_cap + 1)
    text, _ = load_memory(dirs, CONV, window_tokens=32768)
    assert "c" * chat_cap in text and "c" * (chat_cap + 1) not in text
    assert "Tidy it now" in text and "m" * me_cap in text  # the me/ third was not touched
    copies = list(dirs.chat(CONV).glob("history/progress-*.md"))
    assert len(copies) == 1 and copies[0].read_text() == "c" * (chat_cap + 1) and str(copies[0]) in text
    assert load_memory(dirs, CONV, window_tokens=32768) == (text, ["me/rules.md", "chat/progress.md"])  # same bytes again, no second copy
    assert len(list(dirs.chat(CONV).glob("history/*"))) == 1


def test_me_has_its_own_third_a_big_me_never_eats_the_chat(tmp_path: Path):
    me_cap, chat_cap = _budget_chars(32768)
    text, _ = load_memory(_notes(tmp_path, me_cap * 5, chat_cap), CONV, window_tokens=32768)
    assert "m" * (me_cap + 1) not in text and "c" * chat_cap in text


def test_the_budget_scales_with_the_window(tmp_path: Path):
    small_me, _ = _budget_chars(8192)
    big_me, _ = _budget_chars(131072)
    assert small_me < _budget_chars(32768)[0] < big_me
    text, _ = load_memory(_notes(tmp_path, small_me + 1, 10), CONV, window_tokens=8192)
    assert "Tidy it now" in text
    text, _ = load_memory(_notes(tmp_path / "b", small_me + 1, 10), CONV, window_tokens=131072)
    assert "Tidy it now" not in text


def test_no_window_given_means_32k(tmp_path: Path):
    me_cap, _ = _budget_chars(32768)
    a, _ = load_memory(_notes(tmp_path, me_cap + 1, 10), CONV)
    assert "Tidy it now" in a and limits.DEFAULT_WINDOW_TOKENS == 32768


# ---- notebook_resume

def _entries(answer: str) -> list[dict]:
    return [{"role": "user", "page": 1, "text": "hello", "toolCalls": ""}, {"role": "assistant", "page": 1, "text": answer, "toolCalls": ""}]


def test_resume_keeps_1500_characters_of_the_last_answer():
    at = build_resume(_entries("a" * 1500), "", [])
    over = build_resume(_entries("a" * 1501), "", [])
    assert "a" * 1500 in at and "…" not in at
    assert "a" * 1500 not in over and "a" * 1499 + "…" in over


def test_resume_total_is_6000():
    index = "\n".join(f"{n} | when | " + "q" * 150 for n in range(1, 40))
    text = build_resume(_entries("a" * 1500), index, [{"status": "todo", "title": "t" * 100, "note": "n" * 100} for _ in range(8)])
    assert len(text) <= limits.RESUME_MAX_CHARS


# ---- one message

def test_a_message_is_kept_up_to_100000_characters():
    assert _clip("x" * 100_000) == "x" * 100_000
    assert "more characters not kept" in _clip("x" * 100_001)


def test_an_episode_message_is_kept_up_to_100000_characters(tmp_path: Path):
    for size, cut in ((100_000, False), (100_001, True)):
        paths = save_episode(ChatDirs.at(tmp_path / str(size)), CONV, 1, [{"role": "user", "content": "y" * size}], "s")
        assert ("[cut: 1 more characters]" in Path(paths["transcript"]).read_text()) is cut


def test_an_episode_file_stops_at_5_mb(tmp_path: Path):
    many = [{"role": "user", "content": "z" * 100_000} for _ in range(60)]  # 6 MB
    paths = save_episode(ChatDirs.at(tmp_path), CONV, 1, many, "s")
    size = Path(paths["transcript"]).stat().st_size
    assert size <= limits.EPISODE_MAX_BYTES + 200 and size >= limits.EPISODE_MAX_BYTES - 5
    assert "episode file is full" in Path(paths["transcript"]).read_text()[-300:]


def test_the_episode_search_reads_only_the_first_60000_characters(tmp_path: Path):
    dirs = ChatDirs.at(tmp_path)
    early = "needleearly " + "w " * 10
    late = "needlelate"
    body = early + "f" * (limits.EPISODE_INDEX_CHARS - len(early) - 200) + " " + "g" * 400 + " " + late
    save_episode(dirs, CONV, 1, [{"role": "user", "content": body}], "plain summary")
    assert search_episodes(dirs, CONV, "needleearly", known=lambda _conv: True)
    assert not search_episodes(dirs, CONV, "needlelate", known=lambda _conv: True)
    _index_for(dirs)  # the index exists and was built from the capped text


# ---- saved tool output

def test_unreferenced_outputs_live_30_days(tmp_path: Path):
    store = OutputStore(tmp_path / "o")
    assert store.max_age == 30 * 24 * 3600 and store.max_bytes == 500 * 1024 * 1024
    digest.configure(store)
    try:
        fresh, stale = store.save("a" * 50), store.save("b" * 50)
        for ident, days in ((fresh, 29), (stale, 31)):
            past = time.time() - days * 24 * 3600
            os.utime(store.root / f"{ident}.txt", (past, past))
        store.cleanup()
        assert (store.root / f"{fresh}.txt").exists() and not (store.root / f"{stale}.txt").exists()
    finally:
        digest.configure(None)


def _entry(ident: str) -> LedgerEntry:
    return {"n": 1, "t": 0, "tool": "web_fetch", "args": "", "ok": True, "digest": "", "facts": [], "out": f"output_read id={ident}", "msg": "", "private": False}


def test_a_ledger_output_is_copied_up_to_1_mb(tmp_path: Path):
    store = OutputStore(tmp_path / "o")
    digest.configure(store)
    try:
        at, over = store.save("x" * 1_000_000), store.save("y" * 1_000_001)
        folder = tmp_path / "chat"
        copy_outputs([_entry(at), _entry(over)], folder)
        assert (folder / "outputs" / f"{at}.txt").exists() and not (folder / "outputs" / f"{over}.txt").exists()
    finally:
        digest.configure(None)


def test_a_chat_keeps_at_most_100_mb_of_copies(tmp_path: Path):
    store = OutputStore(tmp_path / "o")
    digest.configure(store)
    try:
        ids = [store.save(str(n) * 1_000_000) for n in range(1, 4)]
        folder = tmp_path / "chat"
        (folder / "outputs").mkdir(parents=True)
        (folder / "outputs" / "filler.txt").write_bytes(b"f" * (limits.OUTPUT_COPY_CHAT_MAX_BYTES - 1_000_000))
        copy_outputs([_entry(i) for i in ids], folder)
        assert (folder / "outputs" / f"{ids[0]}.txt").exists() and not (folder / "outputs" / f"{ids[1]}.txt").exists()
    finally:
        digest.configure(None)
