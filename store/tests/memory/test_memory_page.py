"""Memory v2 slice 5, the data of the Memory page (docs/plans/memory-v2.md section 10): the person's own notes, the chats with their counts,
one chat's remembered notes and stored parts, one part with the way to its exact words, and the one editor (me/rules.md, me/progress.md).
Chats are saved the way the app saves them (save_episode, record_episode), with invented contents."""

import json
import os
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from chatstore import digest, memory_files, memory_notes, memory_page, memory_tree
from chatstore.chatdirs import ChatDirs
from chatstore.db import Store
from chatstore.digest import OutputStore
from chatstore.episodes import save_episode
from chatstore.limits import ME_HISTORY_KEEP, ME_NOTE_MAX_CHARS, MEMORY_PAGE_SIZE, NOTE_READ_MAX_BYTES, WORDS_PAGE_BYTES
from chatstore.server import make_server

CONV = "9ad6d2a6-aaaa-bbbb-cccc-0123456789ab"
OTHER = "f8ce0687-fbc1-4908-b2ae-d4c05213ddb5"
JOB = "j-0a1b2c3d"
RUN_SECRET = "mail-body-that-must-never-be-listed-5521"

MESSAGES = [
    {"role": "user", "content": "Let's set up the orders database. We decided to use PostgreSQL instead of MongoDB. The budget we agreed is 48,200 cedis.", "id": "u1", "timestamp": 1765290000000},
    {"role": "assistant", "content": "Running the migration.", "id": "a1", "timestamp": 1765290500000,
     "toolCalls": json.dumps([{"id": "c1", "type": "function", "function": {"name": "sandbox_run", "arguments": json.dumps({"command": "alembic upgrade head"})}}])},
    {"role": "tool", "content": "Running upgrade\nUndefinedColumn: column total of relation orders does not exist\nE-4471 migration 0004 failed", "toolCallId": "c1", "id": "t1"},
    {"role": "user", "content": "From now on keep answers to three bullets.", "id": "u2", "timestamp": 1765291200000},
]


@pytest.fixture(autouse=True)
def _outputs(tmp_path, monkeypatch):
    monkeypatch.setenv("MARGIN_DATA_DIR", str(tmp_path / "margin-data"))
    digest.configure(OutputStore(tmp_path / "outputs"))
    yield
    digest.configure(None)


def dirs_of(tmp_path: Path) -> ChatDirs:
    return ChatDirs.at(tmp_path)


def compact(tmp_path: Path, conv: str = CONV, index: int = 1) -> None:
    d = dirs_of(tmp_path)
    save_episode(d, conv, index, MESSAGES, "Orders database set up.", private_tool=lambda name: False)
    memory_tree.record_episode(d, conv, index, MESSAGES, "Orders database set up.")


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def names(ids: list[str]) -> dict[str, str]:
    return {CONV: "Orders system"}


# ---------------------------------------------------------------- about you and the jobs


def test_about_lists_the_two_notes_the_person_can_edit_and_notes_md_only_when_it_exists(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.me / "rules.md", "Short answers, three bullets at most.\nSecond line.\n")
    first = memory_page.about(d)
    assert [r["key"] for r in first["notes"]] == ["rules", "progress"]
    rules, progress = first["notes"]
    assert rules["line"] == "Short answers, three bullets at most." and rules["editable"] is True and rules["empty"] is False
    assert progress["empty"] is True and progress["line"] == "Nothing written yet"
    write(d.me / "notes.md", "Call me Kofi.\n")
    second = memory_page.about(d)
    notes = next(r for r in second["notes"] if r["key"] == "notes")
    assert notes["editable"] is False and notes["line"] == "Call me Kofi."


def test_about_lists_jobs_with_no_chat_by_name_and_never_a_run_record(tmp_path: Path):
    d = dirs_of(tmp_path)
    folder = d.job(JOB)
    write(folder / "job.json", json.dumps({"id": JOB, "name": "Morning inbox", "schedule": "52 8 * * *", "prompt": "Read my mail"}))
    write(folder / "runs" / "1765290000000.json", json.dumps({"answer": RUN_SECRET}))
    write(folder / "notebook" / "runs.jsonl", RUN_SECRET + "\n")
    answer = memory_page.about(d)
    assert [j["id"] for j in answer["jobs"]] == [JOB] and answer["jobs"][0]["name"] == "Morning inbox"
    assert RUN_SECRET not in json.dumps(answer)


def test_a_damaged_job_file_is_left_out_not_an_error(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.job(JOB) / "job.json", "{not json")
    assert memory_page.about(d)["jobs"] == []


# ---------------------------------------------------------------- the chats


def test_chats_show_note_and_stored_part_counts_and_the_chat_name(tmp_path: Path):
    d = dirs_of(tmp_path)
    compact(tmp_path)
    compact(tmp_path, index=2)
    write(d.chat(CONV) / "rules.md", "Three bullets.\n")
    write(d.chat(CONV) / "progress.md", "Lesson 4.\n")
    write(d.chat(CONV) / "notes.md", "   \n")  # empty: not a note
    page = memory_page.chats(d, names, None, MEMORY_PAGE_SIZE)
    assert page["total"] == 1 and page["hasMore"] is False
    row = page["items"][0]
    assert row["id"] == CONV and row["name"] == "Orders system" and row["notes"] == 2 and row["parts"] == 2


def test_a_chat_with_no_name_is_reported_without_one_and_the_list_is_newest_first_and_paged(tmp_path: Path):
    d = dirs_of(tmp_path)
    for n in range(MEMORY_PAGE_SIZE + 5):
        folder = d.chat(f"c{n:03d}")
        write(folder / "rules.md", "x\n")
        os.utime(folder, (1_700_000_000 + n, 1_700_000_000 + n))
    first = memory_page.chats(d, lambda ids: {}, None, MEMORY_PAGE_SIZE)
    assert len(first["items"]) == MEMORY_PAGE_SIZE and first["hasMore"] is True and first["total"] == MEMORY_PAGE_SIZE + 5
    assert first["items"][0]["id"] == f"c{MEMORY_PAGE_SIZE + 4:03d}" and first["items"][0]["name"] is None
    second = memory_page.chats(d, lambda ids: {}, first["nextCursor"], MEMORY_PAGE_SIZE)
    assert len(second["items"]) == 5 and second["hasMore"] is False and second["nextCursor"] is None
    assert not {r["id"] for r in first["items"]} & {r["id"] for r in second["items"]}


def test_a_run_opened_as_a_chat_is_not_listed_as_a_chat(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.chats / f"sched-{JOB}-1765290000000" / "rules.md", "x")
    write(d.chat(CONV) / "rules.md", "x")
    assert [r["id"] for r in memory_page.chats(d, names, None, 50)["items"]] == [CONV]


@pytest.mark.parametrize("cursor", ["-5", "zzz", "", "1:", ":a", "x" * 500])
def test_a_bad_cursor_is_the_first_page_not_an_error(tmp_path: Path, cursor: str):
    write(dirs_of(tmp_path).chat(CONV) / "rules.md", "x")
    assert len(memory_page.chats(dirs_of(tmp_path), names, cursor, 50)["items"]) == 1


def test_the_cursor_is_a_place_in_the_order_so_a_chat_that_moves_up_does_not_repeat_or_skip_one(tmp_path: Path):
    d = dirs_of(tmp_path)
    for n in range(12):
        folder = d.chat(f"c{n:03d}")
        write(folder / "rules.md", "x\n")
        os.utime(folder, (1_700_000_000 + n, 1_700_000_000 + n))
    first = memory_page.chats(d, lambda ids: {}, None, 5)
    os.utime(d.chat("c000"), (1_800_000_000, 1_800_000_000))  # the oldest chat is touched: it jumps to the top while the person is reading page 1
    second = memory_page.chats(d, lambda ids: {}, first["nextCursor"], 5)
    seen = [r["id"] for r in first["items"]] + [r["id"] for r in second["items"]]
    assert len(seen) == len(set(seen)) and "c000" not in seen and second["items"][0]["id"] == "c006"


# ---------------------------------------------------------------- one chat


def test_one_chat_shows_what_is_remembered_and_the_stored_parts_oldest_first(tmp_path: Path):
    d = dirs_of(tmp_path)
    compact(tmp_path)
    compact(tmp_path, index=2)
    write(d.chat(CONV) / "rules.md", "Three bullets at most.\nAlways show the SQL.\n")
    write(d.chat(CONV) / "notebook" / "index.md", "# Notebook index\n")
    write(d.chat(CONV) / "notebook" / "pages" / "0001.md", "# Page 1\n")
    view = memory_page.chat(d, CONV, "Orders system")
    assert view["name"] == "Orders system"
    assert [r["key"] for r in view["remembered"]] == ["rules", "notebook"]
    assert view["remembered"][0]["line"] == "Three bullets at most." and view["remembered"][1]["line"].startswith("1 page")
    assert [p["id"] for p in view["parts"]] == ["n1", "n2"]
    first = view["parts"][0]
    assert first["kind"] == "leaf" and first["decisions"] >= 1 and first["actions"] == 1 and first["title"]


def test_a_chat_with_no_tree_and_nothing_remembered_is_empty_not_an_error(tmp_path: Path):
    d = dirs_of(tmp_path)
    d.chat(CONV).mkdir(parents=True)
    view = memory_page.chat(d, CONV, None)
    assert view["remembered"] == [] and view["parts"] == []
    assert not d.tree_file(CONV).exists(), "looking at a chat with nothing stored writes nothing"


def test_a_chat_that_does_not_exist_is_not_found(tmp_path: Path):
    with pytest.raises(memory_page.NotFound):
        memory_page.chat(dirs_of(tmp_path), OTHER, None)


def test_a_damaged_node_file_is_made_again_from_its_episode(tmp_path: Path):
    compact(tmp_path)
    node = dirs_of(tmp_path).episodes(CONV) / "node-01.json"
    node.write_text("{ damaged", encoding="utf-8")
    view = memory_page.chat(dirs_of(tmp_path), CONV, None)
    assert [p["id"] for p in view["parts"]] == ["n1"]
    assert json.loads(node.read_text(encoding="utf-8"))["id"] == "n1"


def test_a_damaged_node_with_no_episode_is_left_out(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.episodes(CONV) / "node-01.json", "{ damaged")
    assert memory_page.chat(d, CONV, None)["parts"] == []


@pytest.mark.parametrize("bad", ["../etc", "a/b", "", "a b", "x" * 81, "..", "a\n"])
def test_a_bad_chat_id_is_refused_everywhere(tmp_path: Path, bad: str):
    d = dirs_of(tmp_path)
    for call in (lambda: memory_page.chat(d, bad, None), lambda: memory_page.text(d, "chat", bad, "rules"), lambda: memory_page.part(d, bad, "n1"), lambda: memory_page.words(d, bad, "n1", 0)):
        with pytest.raises(memory_page.BadRequest):
            call()


# ---------------------------------------------------------------- the plain text pages


def test_a_remembered_note_opens_as_plain_text(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.chat(CONV) / "progress.md", "Lesson 4: fractions.\n")
    shown = memory_page.text(d, "chat", CONV, "progress")
    assert shown["text"] == "Lesson 4: fractions.\n" and shown["editable"] is False and shown["scope"] == "chat" and shown["truncated"] is False


def test_the_notebook_opens_as_its_index(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.chat(CONV) / "notebook" / "index.md", "# Notebook index\n1 | 12-08 | first question\n")
    assert "first question" in memory_page.text(d, "chat", CONV, "notebook")["text"]


@pytest.mark.parametrize("scope,key", [("chat", "job"), ("chat", "../rules"), ("me", "notebook"), ("me", "jobs/j-0a1b2c3d/runs/1"), ("elsewhere", "rules"), ("me", "ME")])
def test_only_the_named_notes_can_be_read(tmp_path: Path, scope: str, key: str):
    d = dirs_of(tmp_path)
    write(d.me / "ME.md", "index")
    with pytest.raises(memory_page.BadRequest):
        memory_page.text(d, scope, CONV, key)


def test_a_missing_note_is_not_found_and_a_missing_me_note_opens_empty_for_the_editor(tmp_path: Path):
    d = dirs_of(tmp_path)
    with pytest.raises(memory_page.NotFound):
        memory_page.text(d, "chat", CONV, "rules")
    shown = memory_page.text(d, "me", CONV, "rules")
    assert shown["text"] == "" and shown["editable"] is True


def test_a_note_that_is_a_link_is_not_followed(tmp_path: Path):
    d = dirs_of(tmp_path)
    outside = tmp_path / "outside-secret.txt"
    outside.write_text("the text of a file outside the app folders", encoding="utf-8")
    (d.chat(CONV)).mkdir(parents=True)
    os.symlink(outside, d.chat(CONV) / "rules.md")
    d.me.mkdir(parents=True)
    os.symlink(outside, d.me / "progress.md")
    with pytest.raises(memory_page.NotFound):
        memory_page.text(d, "chat", CONV, "rules")
    assert "outside" not in json.dumps(memory_page.chat(d, CONV, None)) and memory_page.text(d, "me", CONV, "progress")["text"] == ""
    assert next(r for r in memory_page.about(d)["notes"] if r["key"] == "progress")["empty"] is True


def test_a_chat_folder_that_is_a_link_out_of_the_data_folder_shows_nothing(tmp_path: Path):
    d = dirs_of(tmp_path)
    elsewhere = tmp_path.parent / (tmp_path.name + "-elsewhere")
    write(elsewhere / "rules.md", "private text from another place")
    d.chats.mkdir(parents=True)
    os.symlink(elsewhere, d.chats / CONV)
    with pytest.raises(memory_page.NotFound):
        memory_page.text(d, "chat", CONV, "rules")


def test_a_long_note_is_cut_and_says_so(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.chat(CONV) / "notes.md", "n" * 300_000)
    shown = memory_page.text(d, "chat", CONV, "notes")
    assert shown["truncated"] is True and len(shown["text"]) <= 200_000


# ---------------------------------------------------------------- one stored part, and its exact words


def test_a_part_page_is_the_text_of_the_file_the_model_reads(tmp_path: Path):
    compact(tmp_path)
    shown = memory_page.part(dirs_of(tmp_path), CONV, "n1")
    on_disk = (dirs_of(tmp_path).episodes(CONV) / "node-01.md").read_text(encoding="utf-8")
    assert shown["text"] == on_disk and shown["kind"] == "leaf" and shown["title"]
    assert shown["words"] == {"name": "episode-01.transcript.md", "bytes": (dirs_of(tmp_path).episodes(CONV) / "episode-01.transcript.md").stat().st_size}
    assert "alembic upgrade head" in shown["text"], "the actions the tools took are on the page"


def test_a_group_has_no_exact_words_of_its_own(tmp_path: Path):
    for n in range(1, 31):
        compact(tmp_path, index=n)
    tree = memory_page.chat(dirs_of(tmp_path), CONV, None)
    group = next(p for p in tree["parts"] if p["kind"] == "group")
    assert group["id"] == "g1"
    assert memory_page.part(dirs_of(tmp_path), CONV, "g1")["words"] is None
    assert len(tree["parts"]) < 30, "the first leaves are folded into groups, oldest first"


@pytest.mark.parametrize("bad", ["n", "n0x", "../node-01", "episode-01", "n1/../n2", "x1", ""])
def test_a_part_id_that_is_not_a_node_or_group_id_is_refused(tmp_path: Path, bad: str):
    compact(tmp_path)
    with pytest.raises(memory_page.BadRequest):
        memory_page.part(dirs_of(tmp_path), CONV, bad)


def test_a_part_that_is_not_there_is_not_found(tmp_path: Path):
    compact(tmp_path)
    with pytest.raises(memory_page.NotFound):
        memory_page.part(dirs_of(tmp_path), CONV, "n9")


def test_the_exact_words_come_in_pages_that_join_back_to_the_transcript(tmp_path: Path):
    big = [{"role": "user", "content": ("word " * 4000) + str(n), "id": f"u{n}", "timestamp": 1765290000000 + n} for n in range(5)]
    d = dirs_of(tmp_path)
    save_episode(d, CONV, 1, big, "s", private_tool=lambda name: False)
    memory_tree.record_episode(d, CONV, 1, big, "s")
    whole = (d.episodes(CONV) / "episode-01.transcript.md").read_text(encoding="utf-8")
    assert len(whole) > WORDS_PAGE_BYTES * 2
    joined, offset, pages = "", 0, 0
    while offset is not None:
        page = memory_page.words(d, CONV, "n1", offset)
        joined += page["text"]
        offset, pages = page["next"], pages + 1
        assert pages < 50
    assert joined == whole and page["total"] == len(whole.encode()) and pages >= 3 and page["cut"] is False


def test_words_of_a_transcript_that_is_a_link_are_not_read(tmp_path: Path):
    compact(tmp_path)
    d = dirs_of(tmp_path)
    path = d.episodes(CONV) / "episode-01.transcript.md"
    outside = tmp_path / "outside.txt"
    outside.write_text("not part of any chat", encoding="utf-8")
    path.unlink()
    os.symlink(outside, path)
    with pytest.raises(memory_page.NotFound):
        memory_page.words(d, CONV, "n1", 0)


def test_a_private_tools_output_is_not_on_the_page(tmp_path: Path):
    d = dirs_of(tmp_path)
    mail = [*MESSAGES[:2], {"role": "tool", "content": "From: bank. Balance " + RUN_SECRET, "toolCallId": "c1", "id": "t1"}, MESSAGES[3]]
    save_episode(d, CONV, 1, mail, "s", private_tool=lambda name: True)
    memory_tree.record_episode(d, CONV, 1, mail, "s")
    assert RUN_SECRET not in json.dumps(memory_page.part(d, CONV, "n1")) and RUN_SECRET not in memory_page.words(d, CONV, "n1", 0)["text"]


# ---------------------------------------------------------------- the one editor


def test_saving_a_note_writes_it_whole_keeps_a_copy_of_the_old_one_and_returns_the_new_version(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.me / "rules.md", "Old rule.\n")
    base = memory_page.text(d, "me", CONV, "rules")["version"]
    saved = memory_page.save_me_note(d, "rules", "New rule.\nSecond.\n", base)
    assert (d.me / "rules.md").read_text(encoding="utf-8") == "New rule.\nSecond.\n"
    assert saved["version"] == memory_page.text(d, "me", CONV, "rules")["version"] != base
    copies = list(d.me_history().glob("rules-*.md"))
    assert len(copies) == 1 and copies[0].read_text(encoding="utf-8") == "Old rule.\n"
    assert not list(d.me.glob("*.tmp")), "no half-written temp file is left"
    assert oct((d.me / "rules.md").stat().st_mode & 0o777) == "0o600"


def test_the_first_save_of_a_note_that_does_not_exist_has_nothing_to_copy(tmp_path: Path):
    d = dirs_of(tmp_path)
    base = memory_page.text(d, "me", CONV, "progress")["version"]
    memory_page.save_me_note(d, "progress", "Maths: grade 6.\n", base)
    assert (d.me / "progress.md").read_text(encoding="utf-8") == "Maths: grade 6.\n" and not d.me_history().exists()


def test_a_save_over_a_note_that_changed_meanwhile_is_refused_and_changes_nothing(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.me / "rules.md", "v1\n")
    base = memory_page.text(d, "me", CONV, "rules")["version"]
    write(d.me / "rules.md", "v1 changed by the model\n")
    with pytest.raises(memory_page.Conflict):
        memory_page.save_me_note(d, "rules", "my edit\n", base)
    assert (d.me / "rules.md").read_text(encoding="utf-8") == "v1 changed by the model\n"


def test_a_note_over_the_limit_is_refused_and_the_limit_itself_is_accepted(tmp_path: Path):
    d = dirs_of(tmp_path)
    base = memory_page.text(d, "me", CONV, "rules")["version"]
    with pytest.raises(memory_page.BadRequest):
        memory_page.save_me_note(d, "rules", "x" * (ME_NOTE_MAX_CHARS + 1), base)
    assert not (d.me / "rules.md").exists()
    memory_page.save_me_note(d, "rules", "x" * ME_NOTE_MAX_CHARS, base)
    assert len((d.me / "rules.md").read_text(encoding="utf-8")) == ME_NOTE_MAX_CHARS


@pytest.mark.parametrize("key", ["notes", "ME", "../rules", "jobs", "", "rules.md"])
def test_only_rules_and_progress_can_be_written(tmp_path: Path, key: str):
    d = dirs_of(tmp_path)
    with pytest.raises(memory_page.BadRequest):
        memory_page.save_me_note(d, key, "text", "")


def test_a_save_never_writes_through_a_link(tmp_path: Path):
    d = dirs_of(tmp_path)
    outside = tmp_path / "outside.txt"
    outside.write_text("keep me", encoding="utf-8")
    d.me.mkdir(parents=True)
    os.symlink(outside, d.me / "rules.md")
    base = memory_page.text(d, "me", CONV, "rules")["version"]  # a link reads as empty
    memory_page.save_me_note(d, "rules", "mine\n", base)
    assert outside.read_text(encoding="utf-8") == "keep me" and not (d.me / "rules.md").is_symlink()


def test_only_the_newest_copies_are_kept(tmp_path: Path):
    d = dirs_of(tmp_path)
    for n in range(ME_HISTORY_KEEP + 6):
        base = memory_page.text(d, "me", CONV, "rules")["version"]
        memory_page.save_me_note(d, "rules", f"version {n}\n", base)
    assert len(list(d.me_history().glob("rules-*.md"))) == ME_HISTORY_KEEP


def test_text_that_is_not_text_is_refused(tmp_path: Path):
    d = dirs_of(tmp_path)
    for bad in (None, 5, ["a"]):
        with pytest.raises(memory_page.BadRequest):
            memory_page.save_me_note(d, "rules", bad, "")


# ---------------------------------------------------------------- over HTTP


def start(tmp_path: Path):
    store = Store(":memory:")
    store.put("conversations", [{"id": CONV, "name": "Orders system", "lastModified": 1}])
    server = make_server(store, chat_dirs=dirs_of(tmp_path), tree_background=False, allowed_origins={"http://app.local"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def api(server, path: str, body: dict | None = None):
    token = json.load(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{server.server_port}/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})))["token"]
    req = urllib.request.Request(f"http://127.0.0.1:{server.server_port}{path}", data=json.dumps(body).encode() if body is not None else None, headers={"content-type": "application/json", "x-margin-ui": token})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as error:
        return error.code, json.load(error)


def test_the_routes_answer_the_whole_flow_and_refuse_what_they_should(tmp_path: Path):
    d = dirs_of(tmp_path)
    compact(tmp_path)
    write(d.me / "rules.md", "Short answers.\n")
    server = start(tmp_path)
    try:
        status, about = api(server, "/api/memory/about")
        assert status == 200 and about["notes"][0]["line"] == "Short answers."
        status, listing = api(server, "/api/memory/chats?limit=50")
        assert status == 200 and listing["items"][0]["name"] == "Orders system" and listing["items"][0]["parts"] == 1
        status, view = api(server, f"/api/memory/chat?conv={CONV}")
        assert status == 200 and view["name"] == "Orders system" and view["parts"][0]["id"] == "n1"
        status, part = api(server, f"/api/memory/part?conv={CONV}&id=n1")
        assert status == 200 and part["text"] == (d.episodes(CONV) / "node-01.md").read_text(encoding="utf-8") and part["chatName"] == "Orders system"
        status, words = api(server, f"/api/memory/words?conv={CONV}&id=n1&offset=0")
        assert status == 200 and "PostgreSQL" in words["text"] and words["next"] is None
        status, shown = api(server, "/api/memory/text?scope=me&key=rules")
        assert status == 200 and shown["editable"] is True
        status, saved = api(server, "/api/memory/me-note", {"key": "rules", "text": "Shorter.\n", "base": shown["version"]})
        assert status == 200 and (d.me / "rules.md").read_text(encoding="utf-8") == "Shorter.\n"
        status, again = api(server, "/api/memory/me-note", {"key": "rules", "text": "stale\n", "base": shown["version"]})
        assert status == 409 and "changed" in again["error"]
        for path in ("/api/memory/chat?conv=../x", "/api/memory/part?conv=%2E%2E&id=n1", f"/api/memory/part?conv={CONV}&id=../x", "/api/memory/text?scope=me&key=ME", "/api/memory/words?conv=a%2Fb&id=n1"):
            assert api(server, path)[0] == 400, path
        assert api(server, f"/api/memory/part?conv={CONV}&id=n9")[0] == 404
        assert api(server, f"/api/memory/chat?conv={OTHER}")[0] == 404
        assert api(server, "/api/memory/me-note", {"key": "notes", "text": "x", "base": ""})[0] == 400
        assert api(server, "/api/memory/me-note", {"key": "rules", "text": "x" * (ME_NOTE_MAX_CHARS + 1), "base": saved["version"]})[0] == 400
    finally:
        server.shutdown()


def test_a_note_that_is_a_link_to_another_chats_note_inside_the_data_folder_is_not_followed_either(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.chat(OTHER) / "rules.md", "the other chat's private rule")
    d.chat(CONV).mkdir(parents=True)
    os.symlink(d.chat(OTHER) / "rules.md", d.chat(CONV) / "rules.md")
    with pytest.raises(memory_page.NotFound):
        memory_page.text(d, "chat", CONV, "rules")
    assert "private rule" not in json.dumps(memory_page.chat(d, CONV, None))


# ---------------------------------------------------------------- review fixes


def test_a_100_kb_note_can_be_opened_shortened_and_saved_without_a_conflict(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.me / "progress.md", "line of the progress note\n" * 4000)  # about 100 KB
    shown = memory_page.text(d, "me", CONV, "progress")
    assert len((d.me / "progress.md").read_bytes()) > 90_000 and shown["editable"] is True and shown["truncated"] is False
    memory_page.save_me_note(d, "progress", "short now\n", shown["version"])
    assert (d.me / "progress.md").read_text(encoding="utf-8") == "short now\n"
    assert any(d.me_history().glob("progress-*.md"))


def test_a_note_over_the_read_limit_is_not_editable_and_says_why_in_plain_words(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.me / "rules.md", "r" * (NOTE_READ_MAX_BYTES + 10))
    shown = memory_page.text(d, "me", CONV, "rules")
    assert shown["editable"] is False and shown["truncated"] is True and "too long to edit" in shown["reason"] and "written by Margin" not in shown["reason"]
    with pytest.raises(memory_page.BadRequest):
        memory_page.save_me_note(d, "rules", "x", shown["version"])
    assert (d.me / "rules.md").stat().st_size == NOTE_READ_MAX_BYTES + 10


def test_a_note_that_is_not_utf8_is_not_editable_and_is_never_saved_over(tmp_path: Path):
    d = dirs_of(tmp_path)
    d.me.mkdir(parents=True)
    (d.me / "rules.md").write_bytes(b"caf\xe9 au lait\n")
    shown = memory_page.text(d, "me", CONV, "rules")
    assert shown["editable"] is False and "UTF-8" in shown["reason"]
    with pytest.raises(memory_page.BadRequest):
        memory_page.save_me_note(d, "rules", "new", shown["version"])
    assert (d.me / "rules.md").read_bytes() == b"caf\xe9 au lait\n" and not d.me_history().exists()


def test_notes_md_says_it_is_read_only_without_calling_your_rules_margins(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.me / "notes.md", "Call me Kofi.\n")
    shown = memory_page.text(d, "me", CONV, "notes")
    assert shown["editable"] is False and shown["reason"]
    assert memory_page.text(d, "me", CONV, "rules")["reason"] is None


def test_a_dangling_link_in_me_history_does_not_stop_a_save(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.me / "rules.md", "old\n")
    d.me_history().mkdir(parents=True)
    os.symlink(tmp_path / "nowhere.md", d.me_history() / "rules-00000000T000000-deadbeef.md")
    memory_page.save_me_note(d, "rules", "new\n", memory_page.text(d, "me", CONV, "rules")["version"])
    assert (d.me / "rules.md").read_text(encoding="utf-8") == "new\n"


def test_the_note_is_written_before_old_copies_are_pruned(tmp_path: Path, monkeypatch):
    d = dirs_of(tmp_path)
    write(d.me / "rules.md", "old\n")
    monkeypatch.setattr(memory_notes, "_prune", lambda folder, stem: (_ for _ in ()).throw(OSError("disk")))
    with pytest.raises(OSError):
        memory_page.save_me_note(d, "rules", "new\n", memory_page.text(d, "me", CONV, "rules")["version"])
    assert (d.me / "rules.md").read_text(encoding="utf-8") == "new\n", "a failure while tidying never loses the save"


def test_a_link_where_me_history_should_be_is_refused_and_nothing_is_written_through_it(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.me / "rules.md", "old\n")
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    os.symlink(elsewhere, d.me_history())
    with pytest.raises(memory_page.BadRequest):
        memory_page.save_me_note(d, "rules", "new\n", memory_page.text(d, "me", CONV, "rules")["version"])
    assert not list(elsewhere.iterdir()) and (d.me / "rules.md").read_text(encoding="utf-8") == "old\n"


def test_the_history_folder_is_made_private(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.me / "rules.md", "old\n")
    memory_page.save_me_note(d, "rules", "new\n", memory_page.text(d, "me", CONV, "rules")["version"])
    assert oct(d.me_history().stat().st_mode & 0o777) == "0o700"


def test_two_saves_with_the_same_base_cannot_both_win(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.me / "rules.md", "base\n")
    base = memory_page.text(d, "me", CONV, "rules")["version"]
    results: list[str] = []

    def attempt(text: str) -> None:
        try:
            memory_page.save_me_note(d, "rules", text, base)
            results.append("saved")
        except memory_page.Conflict:
            results.append("conflict")

    threads = [threading.Thread(target=attempt, args=(f"writer {n}\n",)) for n in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == ["conflict"] * 5 + ["saved"]


def test_looking_at_a_part_or_its_words_never_rebuilds_the_tree(tmp_path: Path):
    compact(tmp_path)
    d = dirs_of(tmp_path)
    d.tree_file(CONV).unlink()
    (d.episodes(CONV) / "group-01.json").unlink(missing_ok=True)
    assert memory_page.part(d, CONV, "n1")["title"] and memory_page.words(d, CONV, "n1", 0)["text"]
    assert not d.tree_file(CONV).exists(), "a page that only looks writes nothing"
    (d.episodes(CONV) / "node-01.md").unlink()
    with pytest.raises(memory_page.NotFound):
        memory_page.part(d, CONV, "n1")
    assert not (d.episodes(CONV) / "node-01.md").exists()


def test_a_chat_still_in_the_old_layout_is_not_moved_by_looking_at_it(tmp_path: Path):
    d = dirs_of(tmp_path)
    old = tmp_path / "episodes" / CONV
    write(old / "episode-01.transcript.md", "# Chat: episode 1\n\n## user\n\nhello\n")
    view = memory_page.chat(d, CONV, None)
    assert view["parts"] == [] and old.is_dir() and not old.is_symlink() and not (d.chats / CONV).exists()
    assert memory_page.chats(d, names, None, 50)["items"][0]["parts"] == 1 and not (d.chats / CONV).exists()
    for call in (lambda: memory_page.part(d, CONV, "n1"), lambda: memory_page.words(d, CONV, "n1", 0)):
        with pytest.raises(memory_page.NotFound):
            call()


def test_a_page_that_ends_in_the_middle_of_a_character_moves_its_end_not_the_character(tmp_path: Path):
    text = "é" * 30_000  # two bytes each
    msgs = [{"role": "user", "content": text, "id": "u1", "timestamp": 1765290000000}]
    d = dirs_of(tmp_path)
    save_episode(d, CONV, 1, msgs, "s", private_tool=lambda name: False)
    memory_tree.record_episode(d, CONV, 1, msgs, "s")
    whole = (d.episodes(CONV) / "episode-01.transcript.md").read_text(encoding="utf-8")
    joined, offset = "", 0
    while offset is not None:
        page = memory_page.words(d, CONV, "n1", offset)
        assert "\ufffd" not in page["text"]
        joined, offset = joined + page["text"], page["next"]
    assert joined == whole
    assert "\ufffd" not in memory_page.words(d, CONV, "n1", 1)["text"], "an offset inside a character starts at the next one"


def test_a_transcript_longer_than_the_page_may_serve_says_it_was_cut(tmp_path: Path, monkeypatch):
    compact(tmp_path)
    monkeypatch.setattr(memory_page, "TRANSCRIPT_SERVE_BYTES", 300)
    page = memory_page.words(dirs_of(tmp_path), CONV, "n1", 0)
    assert page["cut"] is True and page["total"] == 300 and page["next"] is None


def test_the_transcript_cap_is_the_one_the_store_writes_with_room_to_spare():
    from chatstore.limits import EPISODE_MAX_BYTES, TRANSCRIPT_SERVE_BYTES
    assert TRANSCRIPT_SERVE_BYTES > EPISODE_MAX_BYTES


def test_the_words_page_reads_only_its_slice(tmp_path: Path, monkeypatch):
    big = [{"role": "user", "content": "word " * 40_000, "id": "u1", "timestamp": 1765290000000}]
    d = dirs_of(tmp_path)
    save_episode(d, CONV, 1, big, "s", private_tool=lambda name: False)
    memory_tree.record_episode(d, CONV, 1, big, "s")
    asked: list[int] = []
    real = os.pread
    monkeypatch.setattr(os, "pread", lambda fd, n, at: (asked.append(n), real(fd, n, at))[1])
    memory_page.words(d, CONV, "n1", 40_000)
    assert asked and max(asked) <= WORDS_PAGE_BYTES + 4, "never the whole file"


def test_saving_over_http_needs_the_page_token(tmp_path: Path):
    store = Store(":memory:")
    server = make_server(store, chat_dirs=dirs_of(tmp_path), tree_background=False, allowed_origins={"http://app.local"})
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def post(headers: dict[str, str]) -> tuple[int, dict]:
        req = urllib.request.Request(base + "/api/memory/me-note", data=json.dumps({"key": "rules", "text": "x\n", "base": memory_files._version(b"")}).encode(), headers={"content-type": "application/json", **headers})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    try:
        assert post({})[0] == 403 and post({"x-margin-ui": "wrong"})[0] == 403
        assert not (dirs_of(tmp_path).me / "rules.md").exists()
        tokened = urllib.request.Request(base + "/api/ui-token", headers={"Origin": "http://app.local", "Sec-Fetch-Site": "same-origin"})
        token = json.load(urllib.request.urlopen(tokened))["token"]
        assert post({"x-margin-ui": token})[0] == 200
    finally:
        server.shutdown()


def test_a_deleted_chat_that_kept_nothing_is_not_listed_but_one_that_kept_something_is(tmp_path: Path):
    d = dirs_of(tmp_path)
    write(d.chat("gone-empty") / "work" / "scratch.txt", "x")  # a folder with nothing remembered, and no chat any more
    write(d.chat("gone-note") / "rules.md", "Keep this.\n")  # deleted, but a note is still held
    write(d.chat("alive-empty") / "work" / "scratch.txt", "x")  # a real chat with nothing stored yet
    page = memory_page.chats(d, lambda ids: {c: "Alive" for c in ids if c == "alive-empty"}, None, MEMORY_PAGE_SIZE)
    ids = {r["id"] for r in page["items"]}
    assert ids == {"gone-note", "alive-empty"} and page["total"] == 2
