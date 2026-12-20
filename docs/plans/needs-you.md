# Plan: urgent updates stay on Home until handled ("Needs you", C-204)

Status: N0 to N5 and N8 are built (`store/src/chatstore/needs_you.py`, routes, Needs you row on Home, `desktop/test/needs-you.mjs`). N6 ("Opened" from every door) and N7 (`/updates?needs=1`) are not built: there is no `NeedsYouList.svelte` and nothing sends `opened`. Written 2026-12-10 against `origin/main` a925ffe.

Maintainer idea (2026-12-09), C-204: "Home 'Catch up' cards today disappear once opened. Urgent items should stay until the person handles them (presses Done, Later, or opens the item). Show the latest 3 urgent in a 'Needs you' row above the normal cards, '+N more' opens All updates; non-urgent keep today's rule (gone once opened)."

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`.

## 1. In plain words
An update marked **urgent** by a scheduled task stays on Home, in a **Needs you** row at the top of Catch up, until the person **opens** it, presses **Done**, or presses **Later** (back tomorrow morning). Home shows the newest 3; **+N more** opens All updates showing only those. Normal Catch up cards are unchanged (gone once opened). State lives in the store on the update, so it survives restarts and other windows.

## 2. What exists today
- Urgent flag: `Updates.add(urgent=)`, set by `notify_me`, `hand_over` and tool-change alerts; Home ignores it today.
- Read state: opening one card marks EVERY unread update of that job read, so "read" cannot mean "handled".
- Catch up topics are rebuilt with new ids every 2 h, so urgent state cannot live there.
- `Updates._write` keeps the newest 200 (no fsync): an unhandled urgent item could be trimmed away.
- Home reads the newest 50 updates; an older urgent item would be missed, so Needs you gets its own query.
- Reuse: `ForYouCard` shape (one primary button, quiet "Mark done" icon, 3 then "Show N more").
- `HomeOverview.svelte` is 317 lines (over the 300 rule): N0 moves code out.

## 3. Decisions

### 3.1 Later: until tomorrow 08:00 local (recommended)
Pressed before 05:00, it returns today at 08:00; otherwise tomorrow at 08:00. The UI computes it (`laterUntil(now)` in `UI/utils/needs-you.ts`) and sends `until` in epoch seconds; the store refuses a past time or one over 7 days ahead. Not "next Catch me up": that can be unapproved, paused or failing (item never returns), and at every 2 h it nags. One press, no picker. Hint: "Later: hides it until tomorrow morning".

### 3.2 What counts as urgent
Open urgent = `urgent === true`, `handled` empty, `laterUntil` empty or past, and the title does not start with "Needs your input:" or "Ready for your review:" (already a "For you" card). Failures (`problem`, `missed`, `skipped`) are not urgent and stay red. One rule, in `STORE/needs_you.py`; the UI reads `GET /api/updates/needs`. No double show: a normal Catch up card sourced to an urgent update is left out; before the first catch-up run urgent updates are left out of update-built cards.

### 3.3 Where the state lives
New optional fields on each item in `~/.margin/schedule/updates.json`: `handled` (`"done"`, `"opened"` or null), `handledAt`, `laterUntil`. Done and opened also set `read: true` (Dock badge drops); Later leaves `read`. No migration or version bump (missing = not handled; an older store keeps the fields). Writes: temp file, fsync, `os.replace`, 0600, under `Updates._lock`. Later is an absolute time checked on read (no timer). Trim drops oldest non-open-urgent first; at most 50 open urgent kept (file bounded at 200 + 50). Rejected: `catchup.json` (rebuilt every run), `chats.db` (updates not there), a separate `needs.json` (two files to keep in step).

### 3.4 What "handled" means
- **Open** (Needs you row, Updates row, notification link `margin://open?update=`, a Catch up topic sourced to it): `handled: "opened"`, then navigate as today.
- **Done** (quiet check icon): `handled: "done"`, no navigation.
- **Later** (quiet clock icon): `laterUntil` set.
- **Dismiss / Clear all:** item deleted.
- **Mark all read:** read only; urgent items STAY (default, see open questions).

## 4. The store
- `STORE/needs_you.py` (new, about 80 lines, pure): `SKIP_PREFIXES`, `HOW = ("done","opened","later")`, `MAX_LATER_SECONDS = 7*86400`, `KEEP_OPEN_MAX = 50`; `is_open`, `check_handle`, `trim`.
- `STORE/updates.py`: `handle(update_id, how, until)`, `needs(limit=3)` returns `{items, total}`, `_write` uses `trim` and fsyncs, `sourcelog.write("updates","handled", id, how)` (ids and outcome only).
- `STORE/updates_routes.py` (new): `GET /api/updates/needs?limit=3` (1..50); `POST /api/updates/handle {id, how, until?}` returns `{item}`, or 400 in plain words ("Later needs a time in the next 7 days."), or 404 "That update is gone."; id checked against `UPDATE_ID`. `server.py` gets dispatch lines only.

## 5. The UI
- `updates.service.ts`: `UpdateItem` gains `handled`, `laterUntil`; `listNeeds`, `handleUpdate`.
- `UI/utils/needs-you.ts` (pure): `NEEDS_FIRST = 3`, `laterUntil`, `needsRow`.
- `home-brief.ts`: `topicViews` leaves out urgent-sourced topics; `briefLine(todos, topics, needs)` puts "N urgent" first.
- `home.service.ts`: `loadHome` reads `/api/updates/needs?limit=3` into `snap.needs` (null on an older store: row hidden).
- `NeedsYouCard.svelte` (`ForYouCard` shape): bold title, two-line summary, "From <job> · 2 h ago", "Urgent" chip with bell in attention tone (NOT red: red is failures only), ONE primary "Open", quiet Done and Later icons, whole card opens it.
- `HomeNeedsYou.svelte`: "Needs you" heading with total, up to 3 cards, "+N more" (ghost, `min-h-11`) to `/updates?needs=1`. `HomeTopics.svelte` renders it above the grid; with urgent items and no normal cards the empty line reads "Nothing else new."
- `/updates?needs=1`: `NeedsYouList.svelte` (up to 50 cards, "Show all updates" link); not a new destination, so no new shortcut.

### 5.1 States
First load: existing skeleton, Needs you arrives with the content. 0 urgent: no row at all (no stub). 1 or 3: that many cards. 4+: newest 3 plus "+N more". Store down: existing `LoadError`. Older store (404): row hidden. Done or Later fails: card stays, note line says why in plain words.

### 5.2 390 px
One column, actions wrap below the text; Open, Done, Later at least 44 px; "+N more" full width 44 px; no horizontal overflow; no carousel.

### 5.3 One decision per screen
Each card asks one thing with one verb button; Done and Later are quiet icons, no menu; Later has no picker; "+N more" leads to the same cards, not settings.

## 6. Tests
- Store pytest `store/tests/jobs/test_needs_you.py`: `is_open` truth table, `handle` (done, opened, later, bad input gives plain 400, unknown id 404), `needs` ordering and Later return, restart safety and mode 0600, trim keeps open urgent, old-file compatibility, real-server routes, `sourcelog` ids only.
- UI vitest: `needs-you.test.ts` (`laterUntil` incl. daylight-saving, `needsRow`, `topicViews`, `briefLine`); client harness (0 shows no section, 4 shows 3 + "+1 more", Done and Later calls, 44 px at 390).
- E2E `desktop/test/needs-you.mjs` (real Electron, throwaway store): 0, 1, 3, 5 urgent at 1440 and 390, dark and light; no overflow, 44 px, Done persists across a store restart, Later hides, Open then Back shows it gone, "+N more" opens 5 cards. Read each screenshot at full size.

## 7. Slices
Ground rules: one concern per slice, files at or under 300 lines, RED test first, one PR per slice, HIGH gets an Opus review.

- **N0** Move Home's open helpers to `UI/services/home-open.ts`; MEDIUM; built.
- **N1** The urgent rule, pure (`needs_you.py`); MEDIUM; built.
- **N2** Per-item state on the update (`updates.py`); HIGH (writes the person's data file; trim change); built.
- **N3** Routes (`updates_routes.py`, `server.py` dispatch); MEDIUM; built.
- **N4** UI service and pure rules; MEDIUM; built.
- **N5** The Needs you row (`NeedsYouCard`, `HomeNeedsYou`); MEDIUM; built.
- **N6** "Opened" everywhere (`home-open.ts`, `UpdatesList.svelte` `open()`, notification-link path); each door calls `handleUpdate(id,'opened')` exactly once; **not built**.
- **N7** `/updates?needs=1` (`NeedsYouList.svelte`); **not built**.
- **N8** Screenshots and e2e; built.

Order: N1, N2, N3 (store, one builder; N0 alongside), then N4, N5, N6, N7, N8 last. Stale copies updated: `updates.py` docstring, `server.py` route list, `HomeOverview`/`HomeTopics` headers.

## 8. Risks
- Trim change loses data: N2 tests and the 50 cap; Opus checks Clear still deletes.
- Duplicate cards (Needs you with Catch up or For you): one rule each (3.2), unit tests.
- Opening in one place but not another: N6 lists every door, a test per door.
- Older store without the route: row hides; the stale-build prompt asks to restart the store.
- Clock skew or daylight saving: absolute epoch times, a unit test.

## 9. Open questions for the maintainer (each has a default; none blocks building)
1. **Later:** tomorrow 08:00 (default) or next Catch me up?
2. **Mark all read:** also clear urgent items? Default: no; Dismiss and Clear do.
3. **Name:** "Needs you" inside Catch up, next to "For you". Default: keep the board's wording.
