# Pagination audit

Owner, 2026-12-08: "we are not paginating things, either we lazy load paginations or use real paginations but we cant just be showing everything."

Rule from this audit: **no list loads or shows everything.** A list that can grow without a fixed ceiling is read a page at a time.
A list the code itself caps at a small fixed number may stay whole, and the cap is written down here.

## The mechanism (one for all)

- **Store.** `GET <list>?limit=N&cursor=...` answers `{items, nextCursor, hasMore}`. The order is newest first with the
  row id as tie-break (a keyset, not an offset), so a row added or removed between two pages never repeats or skips one.
  The cursor is opaque (`store/src/chatstore/pager.py`). `limit` is cut to `MAX_PAGE` (200) on the server; below 1 is a 400.
  A call with no `limit` and no `cursor` still gets the old plain answer, so an old desktop build keeps working.
- **UI.** `InfiniteList` (`ui/apps/chat/src/lib/utils/infinite-list.svelte.ts`) holds the pages loaded, shares one request
  between scroll events, drops answers that arrive after a reset, keeps what is shown when a page fails, and merges a poll into
  the newest page. `InfiniteSentinel.svelte` ends a list: scrolling near it loads the next page, the **Load more** button is
  always there for the keyboard (under reduced motion it is the only way a page loads), and skeleton rows of the same
  height stand in while a page comes, so nothing below jumps. `useKeepScroll` keeps the place for Back.
- Counts: shown exactly only when the store has them for free (the Updates unread count is exact; chat counts are not shown).

## The lists

| List | Where | Store route and limit today | Rows it can reach | What it did | Fix |
|---|---|---|---|---|---|
| Chats list and sidebar Recents | `stores/conversations/index.svelte.ts` (`loadConversations`), `SidebarNavigationConversationList.svelte` | `GET /api/conversations` had no limit | unbounded (thousands) | read every chat document at start, rendered all on "Show more" | **Paged**: 50 newest, plus every pinned and every grouped chat (so those sections are whole: each section is read by its own cursor, 200 a request, until it ends), Load more at the end of Recents. A scheduled run's chat never takes a slot. |
| Search dialog, titles | `DialogSearch.svelte` | filtered the loaded list in the browser | unbounded | with a query, all matching titles | **Paged**: the store matches names alone (`q=` with `scope=name`, so words inside chats cannot crowd the names out of a page), 50 per page, Load more at the end of Chats |
| Search dialog, messages | `DialogSearch.svelte`, `conversation-search.service.ts` (`ConversationContentSearch`) | scanned the whole list, one request a chat | unbounded | stopped at 20 matches, no way to see more | **Paged by the store**: one ranked word search (FTS5, `group=chat`), 20 chats per page, best first, the next page on Load more. No chat is read into the page to be searched |
| Mobile search page | `routes/search/+page.svelte` | filtered the loaded list | unbounded | all matches | **Same two sections as the dialog, one shared state** (`hooks/conversation-search.svelte.ts`): Chats by name (`scope=name`, 50 a page) and In messages from the ranked word index (`group=chat`, 20 a page), Load more at the end of each; the dialog and this page differ only in how a row is drawn |
| Updates | `UpdatesList.svelte`, `stores/updates.svelte.ts` | `GET /api/updates` returned 100 | store keeps 200 | showed 100 rows, polled all of them every 30 s | **Paged**: 20 a page; the poll refreshes only the newest page and keeps the older pages loaded; read and dismiss change the rows on screen without sending the person back to page one |
| Run history (job page, Runs tab) | `ScheduledJobDetail.svelte`, `RunsTab.svelte` | `GET /api/schedule/runs` limit 30 | store keeps 30 | fetched 30 runs with all their steps every 5 to 10 s | **Paged**: 10 a page (`paged=1`, `before=`); the poll refreshes the newest page only |
| Home: Recent chats | `home.service.ts` `loadHome` | read every chat to show 6 | unbounded | one request for all chats every 10 s | **Fixed**: asks for 6 |
| Home: Catch up topics, For you | `home.service.ts` | updates limit 100, tasks all (store caps 100) | 100 | grouped up to 100 updates | **Bounded**: asks for the newest 50 updates; the Updates page pages the rest |
| Home: Made for you (files) | `artifacts.py` | `listing()` caps at 60 files, scan capped at 2,000 | 60 | shelf shows 6, "See all" opens the Files tab | already fine: the store caps it and the shelf shows 6 |
| Home: Scheduled, On my list | `HomeOverview.svelte`, `home.service.ts`, `tasks_routes.py` | jobs: store caps at 20 (`MAX_JOBS`); tasks `GET /api/tasks?open=1` | 20 and 100 open | all of them; every task, done ones too | jobs already fine. **Tasks bounded** (C-108): the 100 cap counts OPEN tasks only and a done task is never removed, so the whole list had no ceiling. Home asks for the open ones (at most `MAX_TASKS`) and never reads the finished history |
| Scheduled jobs list | `ScheduledList.svelte` | `GET /api/schedule` | 20 (`MAX_JOBS`) | all | already fine: 20 is a hard cap |
| Tasks | `tasks.py` (`MAX_TASKS` 100 open), `tasks_routes.py`, `tasks.service.ts` | `GET /api/tasks` returns every task; `?open=1` the open ones | open: 100; done: unbounded | all | open tasks are capped at 100 (what Home reads). The task page and a run's task still read the whole list (done included) to find one task by id: log a by-id read or a page of done tasks if the history gets long |
| Messages inside a long chat | `chat_path.py` (store), `chat-paging.svelte.ts` (UI), `ChatMessagesEarlier.svelte` | `GET /api/conversations/<id>/messages?limit=&cursor=&through=` | unbounded (20k tested) | loaded and rendered the whole chat | **Paged along the current branch** (C-106): the newest 50 when a chat opens, older pages when the person scrolls up (skeleton rows, scroll place held by an anchor row), `through=` for a jump to a message. Plan and the list of what still reads the whole chat: `docs/plans/chat-paging.md` |
| Export picker | `SettingsChatImportExportTab.svelte`, `ConversationSelection.svelte`, `hooks/export-picker.svelte.ts`, `message-counts.service.ts` | `GET /api/conversations?limit=50&scope=name` (+ `q=`); `POST /api/messages/count-messages` for a page | unbounded | listed every chat, read every chat's messages to count them (one request each) | **Paged** (C-107): 50 chats a page with Load more, found by name in the store, and the message counts of a page come from ONE store call (the route from `store/tests/test_bulk_count.py`). "Everything selected" still means every chat: unloaded chats stay chosen (`utils/page-selection.ts`) and Export reads the rest once, minus what was unticked, so an export is never cut to the loaded pages |
| Models (local) | `routes/models`, `models.service.ts` | the model server's own `/models` | tens | all | already fine: a person's installed models |
| Models (Discover, Hugging Face) | `huggingface.service.ts` | Hub `limit` param | Hub pages | already limited | already fine |
| Logs views | `server.py` `api/logs/tail`, `SystemsPage.svelte` | `lines` clamped 10 to 2000 | 2,000 lines | last N lines | already fine: a bounded tail. Since the all-logs change it is also paged (`before` cursor, "Show earlier lines") and followed from a byte cursor (`after`), one 256 KB block per request |
| Tool lists, MCP tools | `toolsources/mcp.py` `MAX_TOOLS` 200, `jobtools.py` 100 | caps in the store | 200 | all | already fine: capped by the store; board line if a picker is ever added |
| Connectors | `connectors/` registry | code-defined | under 10 | all | already fine: a fixed registry |
| Notes (notebook pages) | `notebook.py` | per chat; `search` returns top N; sync at most 200 messages | 200 per sync | top results | already fine: ranked top-N |
| Artifacts | `artifacts.py` | 60 files | 60 | all | already fine |

## Measured (throwaway store, 5,000 chats made through the API)

Median of 5 requests, local store, 5,000 chats with short names:

| Request | Time | Response |
|---|---|---|
| old: whole list | 8.0 ms | 622,780 bytes |
| page 1 (limit 50) | 2.5 ms | 6,106 bytes |
| title search page (50) | 2.7 ms | 1,279 bytes |

With 2,000 chats in the real Electron app the sidebar's first row painted 123 to 249 ms after reload and the first page was 4,458 bytes. The browser also stopped holding every chat document: the first paint holds 51 rows.

## Not fixed in this PR (each is a board line)

- Long chat: the cumulative token stats read the loaded window only, until older pages are loaded (the Context tab and "can compact" see the whole branch since C-243) (see `docs/plans/chat-paging.md`, follow-ups).
- A pinned or grouped chat beyond the first 200 of each is not in its section until its page loads.
- Export picker (own paging, server-side counts).
- Fork families: archive, move to a group or pin works on the forks that are loaded; a fork not loaded is left as it was.
- Tasks: finding one task by id (the task page, a run's task) still reads the whole list, done tasks included.
