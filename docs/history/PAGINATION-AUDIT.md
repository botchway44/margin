# Pagination audit

Maintainer, 2026-12-08: "we are not paginating things, either we lazy load paginations or use real paginations but we cant just be showing everything."

Rule: **no list loads or shows everything.** A list that can grow without a ceiling is read a page at a time. A list the code caps at a small fixed number may stay whole.

## The mechanism (one for all)

- **Store.** `GET <list>?limit=N&cursor=...` answers `{items, nextCursor, hasMore}`, newest first, row id as tie-break (a keyset, so adds and removes between pages never repeat or skip a row). The cursor is opaque (`store/src/chatstore/pager.py`). `limit` is cut to `MAX_PAGE` (200); below 1 is a 400. A call with no `limit` and no `cursor` still gets the old plain answer, so an old desktop build keeps working.
- **UI.** `InfiniteList` (`ui/apps/chat/src/lib/utils/infinite-list.svelte.ts`) holds the pages and `InfiniteSentinel.svelte` ends a list: scrolling near it loads the next page, **Load more** is always there for the keyboard (the only way under reduced motion), and same-height skeleton rows stand in so nothing jumps. `useKeepScroll` keeps the place for Back.
- Counts are shown only when the store has them for free (Updates unread is exact; chat counts are not shown).

## The lists

| List | Before | Now |
|---|---|---|
| Chats list and sidebar Recents | read every chat, unbounded | **Paged**: 50 newest plus every pinned and grouped chat (each section read by its own cursor, 200 a request). Load more at the end of Recents. A scheduled run's chat never takes a slot. |
| Search dialog, titles | filtered the loaded list | **Paged** by the store (`q=` with `scope=name`), 50 a page |
| Search dialog, messages | scanned every chat, stopped at 20 | **Paged by the store**: one ranked FTS5 search (`group=chat`), 20 chats a page, best first |
| Mobile search page | filtered the loaded list | same two sections as the dialog, one shared state (`hooks/conversation-search.svelte.ts`) |
| Updates | showed 100, polled all every 30 s | **Paged**, 20 a page; the poll refreshes only the newest page; read and dismiss do not reset to page one |
| Run history (job page, Runs tab) | 30 runs with all steps every 5 to 10 s | **Paged**, 10 a page (`paged=1`, `before=`); poll refreshes the newest page only |
| Home: Recent chats | read every chat to show 6 | asks for 6 |
| Home: Catch up, For you | up to 100 updates | newest 50; the Updates page pages the rest |
| Home: Made for you, Scheduled | store caps (60 files, scan 2,000; 20 jobs via `MAX_JOBS`) | already fine |
| Home: On my list | every task, done ones too | **Bounded** (C-108): the 100 cap counts OPEN tasks only and done tasks are never removed, so Home asks for open ones (`?open=1`, at most `MAX_TASKS`) |
| Scheduled jobs list, Artifacts, MCP tools (200), job tools (100), Connectors (fixed registry), Notes (ranked top N, sync at most 200 messages), local Models, Hugging Face Discover | capped in code or the source | already fine |
| Tasks | `GET /api/tasks` returns all | open capped at 100; the task page and a run's task still read the whole list (done included) to find one by id. Log a by-id read or a page of done tasks if history gets long |
| Messages in a long chat | whole chat loaded (20k tested) | **Paged along the current branch** (C-106): newest 50 on open, older pages on scroll up, `through=` for a jump to a message. Plan and what still reads the whole chat: `docs/plans/chat-paging.md` |
| Export picker | listed and counted every chat, one request each | **Paged** (C-107): 50 chats a page; message counts of a page in ONE call. "Everything selected" still means every chat: unloaded chats stay chosen (`utils/page-selection.ts`) and Export reads the rest once, minus what was unticked |
| Logs views | last N lines (`lines` clamped 10 to 2000) | already bounded; also paged (`before`, "Show earlier lines") and followed from a byte cursor (`after`), 256 KB a request |

## Measured (5,000 chats made through the API, local store, median of 5)

| Request | Time | Response |
|---|---|---|
| old: whole list | 8.0 ms | 622,780 bytes |
| page 1 (limit 50) | 2.5 ms | 6,106 bytes |
| title search page (50) | 2.7 ms | 1,279 bytes |

With 2,000 chats in the real app the sidebar's first row painted 123 to 249 ms after reload (first page 4,458 bytes); the first paint holds 51 rows.

## Not fixed in this PR (each is a board line)

- Long chat: cumulative token stats read the loaded window only until older pages load (the Context tab and "can compact" see the whole branch since C-243). See `docs/plans/chat-paging.md`.
- A pinned or grouped chat beyond the first 200 of each is not in its section until its page loads.
- Fork families: archive, move or pin works on the loaded forks only.
- Tasks: finding one by id still reads the whole list.
