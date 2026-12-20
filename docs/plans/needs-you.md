# Plan: urgent updates stay on Home until handled ("Needs you", C-204)

Status: slices N0 to N5 and N8 are built (the rule in `store/src/chatstore/needs_you.py`, the routes, the Needs you row on Home, `desktop/test/needs-you.mjs`). N6 ("Opened" from every door) and N7 (`/updates?needs=1`) are not built: there is no `NeedsYouList.svelte` and nothing sends `opened`. Written 2026-12-10 against `origin/main` a925ffe.

Maintainer idea (2026-12-09), board C-204: "Home 'Catch up' cards today disappear once opened. Urgent items should stay until the person handles them (presses Done, Later, or opens the item). Show the latest 3 urgent in a 'Needs you' row above the normal cards, '+N more' opens All updates; non-urgent keep today's rule (gone once opened)."

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`.

## 1. In plain words

- An update a scheduled task marked **urgent** stays on Home, in a **Needs you** row at the top of Catch up, until the person **opens** it, presses **Done**, or presses **Later** (it comes back tomorrow morning).
- Home shows the newest 3. With more, a **+N more** link opens All updates showing only those.
- Everything else is unchanged: a normal Catch up card is gone once opened.
- The state is kept by the store on the update itself, so it survives restarts, other windows and the phone-width layout.

## 2. What exists today

| Thing | Where | What it means here |
|---|---|---|
| Urgent flag | `STORE/updates.py` `Updates.add(urgent=)`; set by `notify_me` and `hand_over` (`agent_run.py:69-75`, `schedule.py:595,606,765`) and by tool-change alerts (`schedule.py:697`) | the only source of "urgent"; Home ignores it today |
| Read state | `updates.json` `read`; `POST /api/updates/read` | opening one card marks EVERY unread update of that job read (`HomeOverview.openUpdate`), so "read" cannot mean "handled" |
| Catch up cards | `STORE/catchup.py` topics with `seen`; `UI/utils/home-brief.ts` `topicViews`; `HomeTopics.svelte`, `TopicCard.svelte` | topics are rebuilt with new ids every 2 h (`CatchupBook.succeeded`): urgent state cannot live there |
| Trim | `Updates._write` keeps the newest 200, no fsync | an unhandled urgent item could be trimmed away |
| Home data | `UI/services/home.service.ts` reads the newest 50 updates | an older urgent item would be missed: Needs you gets its own query |
| For you | `HomeForYou.svelte`, `ForYouCard.svelte` (one primary button, quiet "Mark done" icon, 3 then "Show N more") | the card shape and the 3-then-more rule to reuse |
| Updates page | `UI/components/app/updates/UpdatesList.svelte` (167 lines) | the "+N more" destination |
| File sizes | `HomeOverview.svelte` 317 (over the 300 rule), `server.py` 1768 | N0 moves code out of `HomeOverview`; `server.py` gets dispatch lines only |

## 3. Decisions

### 3.1 Later: until tomorrow 08:00 local (recommended)

- Rule: pressed before 05:00, it comes back today at 08:00; otherwise tomorrow at 08:00.
- The UI works out the time (`laterUntil(now)` in `UI/utils/needs-you.ts`) and sends `until` in epoch seconds. The store refuses a time in the past or more than 7 days ahead.
- Why not "next Catch me up":
  - Catch me up can be unapproved, paused or failing, and then the item would never return.
  - At every 2 h it nags, which makes Later almost the same as ignoring.
  - The words "until tomorrow morning" are a promise a person understands.
- One press, no picker (one decision per screen). Hint: "Later: hides it until tomorrow morning".

### 3.2 What counts as urgent

- Open urgent means all of these:
  - `urgent === true`;
  - `handled` is empty;
  - `laterUntil` is empty or in the past;
  - the title does not start with "Needs your input:" or "Ready for your review:" (that task is already a "For you" card).
- Failures (`problem`, `missed`, `skipped`) are not urgent: they keep today's rule and stay red. A job paused by failures is already in For you.
- One rule, in one place: `STORE/needs_you.py`. The UI never re-decides it; it reads `GET /api/updates/needs`.
- No double show: a normal Catch up card whose source is an urgent update is left out (open or handled). Before the first catch-up run, urgent updates are left out of the update-built cards.

### 3.3 Where the state lives

- New optional fields on each item in `~/.margin/schedule/updates.json`:
  - `handled`: `"done"`, `"opened"` or null;
  - `handledAt`: seconds or null;
  - `laterUntil`: seconds or null.
- Done and opened also set `read: true`, so the Dock badge drops. Later leaves `read` alone.
- No migration and no version bump: a missing field means not handled. An older store keeps the fields, because it rewrites the dicts it read (a test pins this).
- Restart-safe:
  - writes are temp file, fsync, `os.replace`, 0600, under `Updates._lock`;
  - Later is an absolute time checked when the list is read (no timer), so restarts, sleep and a store that was down all just work.
- Trim: drop the oldest items that are not open urgent first; keep at most 50 open urgent. The file stays bounded at 200 + 50 in the worst case.
- Rejected:
  - `catchup.json`: rebuilt every run;
  - `chats.db`: updates are not there;
  - a separate `needs.json`: two files to keep in step with Clear and trim, and orphan entries.

### 3.4 What "handled" means, by action

| Action | Where | Effect |
|---|---|---|
| Open | Needs you row, Updates page row, notification link (`margin://open?update=`), a Catch up topic whose source is that update | `handled: "opened"`, then navigate as today (`openUpdateTarget`) |
| Done | quiet check icon on the row | `handled: "done"`, no navigation |
| Later | quiet clock icon on the row | `laterUntil` set |
| Dismiss or Clear all | Updates page | the item is deleted, so it is gone |
| Mark all read | Updates page | read only: urgent items STAY (default; see open questions) |

## 4. The store

- `STORE/needs_you.py` (new, about 80 lines, pure):
  - constants: `SKIP_PREFIXES`, `HOW = ("done", "opened", "later")`, `MAX_LATER_SECONDS = 7 * 86400`, `KEEP_OPEN_MAX = 50`;
  - `is_open(item: dict, now: float) -> bool`;
  - `check_handle(how: object, until: object, now: float) -> str | None` returns a plain error or None;
  - `trim(items: list[dict], limit: int, now: float) -> list[dict]`.
- `STORE/updates.py`:
  - `handle(update_id: str, how: str, until: float | None = None) -> dict | None`;
  - `needs(limit: int = 3) -> {"items": [...newest first], "total": n}`;
  - `_write` uses `needs_you.trim` and fsyncs;
  - `sourcelog.write("updates", "handled", id=, how=)` (ids and outcome only, never text);
  - docstring lists the new fields.
- `STORE/updates_routes.py` (new, about 60 lines):
  - `GET /api/updates/needs?limit=3` (1..50, default 3) returns 200 `{items, total}`;
  - `POST /api/updates/handle {id, how, until?}` returns 200 `{item}`, or 400 with plain words ("Later needs a time in the next 7 days."), or 404 "That update is gone.";
  - the id is checked against `UPDATE_ID`.
- `server.py`: the GET dispatch for `["api", "updates", "needs"]` and `handle` in `_updates_post` delegate to `updates_routes`. Docstring line 9 updated. No logic in `server.py`.

## 5. The UI

- `UI/services/updates.service.ts`:
  - `UpdateItem` gains `handled?: 'done' | 'opened' | null` and `laterUntil?: number | null`;
  - `listNeeds(limit = 3): Promise<{ items: UpdateItem[]; total: number }>`;
  - `handleUpdate(id, how, until?)`.
- `UI/utils/needs-you.ts` (new, pure):
  - `NEEDS_FIRST = 3`;
  - `laterUntil(now: Date): number`;
  - `needsRow(listing | null): { shown: UpdateItem[]; more: number }`.
- `UI/utils/home-brief.ts`:
  - `topicViews` leaves out topics sourced to an urgent update, and urgent updates in the update-built fallback;
  - `briefLine(todos, topics, needs = 0)` puts "N urgent" first.
- `UI/services/home.service.ts`: `loadHome` also reads `/api/updates/needs?limit=3` into `snap.needs` (null on an older store, and then the row is hidden).
- `NeedsYouCard.svelte` (new, about 60 lines, the `ForYouCard` shape):
  - bold title, two-line summary, meta "From <jobName> · 2 h ago";
  - status chip "Urgent" with a bell, attention tone (NOT red: red is failures only);
  - ONE primary button "Open", plus quiet icon buttons Done (check) and Later (clock) with tooltips and aria-labels;
  - the whole card opens it (stretched mouse-only layer, as `ForYouCard`).
- `HomeNeedsYou.svelte` (new, about 70 lines):
  - a small "Needs you" heading with the total;
  - a `divide-y` list of up to 3 cards;
  - "+N more" (`Button` ghost, `min-h-11`) going to `/updates?needs=1`;
  - it calls `handleUpdate` and then `onchanged()`.
- `HomeTopics.svelte`: renders `HomeNeedsYou` above the grid when there is at least 1. When there are urgent items and no normal cards, the empty line reads "Nothing else new." instead of "You are up to date."
- `HomeOverview.svelte`: after N0 it is under 300 lines; it gains about 4 lines (pass `needs`, refresh after a change).
- `/updates?needs=1`: new `NeedsYouList.svelte` (the same cards, up to 50, "Show all updates" link back). The route picks it from the hash query. This is not a new destination, so no new shortcut.

### 5.1 States

| Case | Shows |
|---|---|
| first load | the existing Catch up skeleton only; Needs you appears with the content (both come in one answer, so nothing jumps after load) |
| 0 urgent | no Needs you row at all (no stub); Catch up exactly as today |
| 1 | one card, no more link |
| 3 | three cards, no more link |
| 4+ | the newest 3 + "+N more" (N = total - 3) |
| store down | the existing Home `LoadError` |
| older store (404 on needs) | the row is hidden; Home as today |
| Done or Later fails | the card stays; the Home note line says why in plain words ("Could not mark it done: the chat store did not answer.") |

### 5.2 390 px

- One column. Text takes the full width; the status-and-actions column wraps below it (as `ForYouCard`).
- Open, Done and Later are all at least 44 px (`min-h-11`, `size-11`). "+N more" is full width, 44 px.
- No horizontal overflow. No carousel: three stacked cards fit above the fold on a 844 px tall screen, under the greeting and For you.

### 5.3 One decision per screen

- Each card asks one thing, "deal with this", with one verb button. Done and Later are quiet icons, not a menu.
- Later has no picker.
- "+N more" leads to a list of the same cards, not a settings page.

## 6. Tests

- Store pytest, `store/tests/jobs/test_needs_you.py` (new, under 300 lines, fake clock, `tmp_path` only):
  - `is_open` truth table: urgent and not handled is open; done or opened is closed; Later in the future is closed; Later in the past is open; not urgent is never open; a "Needs your input:" title is closed.
  - `handle`: done and opened set `handled`, `handledAt` and `read`; later stores `until`; an unknown id returns None, then 404 at the route; a bad `how`, `until` in the past, more than 7 days ahead, or not a number give plain 400s.
  - `needs`: newest first, `items[:3]` and `total`; a Later item comes back after the clock passes `until`.
  - Restart: a new `Updates()` on the same file sees the state; file mode is 0600; no `.tmp` left.
  - Trim: 210 items with 5 open urgent among the oldest keeps all 5; at most 50 open urgent are kept.
  - Compatibility: an old file without the fields loads as open; `mark()` and `clear()` keep `handled` and `laterUntil` on the items they leave.
  - Routes through the real server (the `serve()` pattern in `test_catchup.py`): the needs GET, the handle POST, 415 without JSON, and messages a person can read.
  - `sourcelog` writes `handled` with id and how only.
- UI vitest:
  - `tests/unit/needs-you.test.ts`: `laterUntil` (04:30 gives today 08:00; 09:00 gives tomorrow 08:00; correct across a daylight-saving day); `needsRow` for 0, 1, 3, 4 and 10 items; `topicViews` leaves out urgent sources, both after and before the first run; `briefLine` with an urgent count.
  - `tests/client/home-needs-you.svelte.test.ts` with a harness (heavy project): 0 shows no section; 4 shows 3 cards and "+1 more"; Done calls `handleUpdate(id, 'done')`; Later sends a future `until`; the buttons are at least 44 px at 390.
- Screenshot and e2e, `desktop/test/needs-you.mjs` (modelled on `home-polish.mjs`):
  - real Electron, throwaway store `:8261` and page server `:8262`, temp data folder and profile; `updates.json` seeded in the store's real shape.
  - For 0, 1, 3 and 5 urgent, at 1440 and 390, dark and light: `SHOTS=<dir>` writes `needs-you-<n>-<width>-<mode>.png`.
  - Checks: card count and "+N more" text; no horizontal overflow; targets at least 44 px at 390; Done removes the card, and it is still gone after the store process is restarted and Home reloaded; Later hides it, and an item seeded with a past `laterUntil` shows; Open navigates, and Back shows the card gone; "+N more" opens `/updates?needs=1` with 5 cards.
  - Read each screenshot at full size before reporting.

## 7. Slices

Ground rules:
- One concern per slice; every file stays at or under 300 lines.
- RED test first and shown.
- Store tests and vitest run on this Mac before pushing; one PR per slice.
- "Same pattern elsewhere" line in each PR.
- HIGH slices get an Opus review before merge.
- Sized for a local Qwen builder: each slice names its exact files and signatures (sections 4 and 5).

| # | Slice | Files | Risk | RED test first | Done when |
|---|---|---|---|---|---|
| N0 | Move Home's open helpers out (no behaviour change) | new `UI/services/home-open.ts` (`openUpdate`, `openTopic`), `HomeOverview.svelte` | MEDIUM (navigation paths) | existing `home-navigates.mjs` and `catchup.mjs` pass before and after | `HomeOverview` under 300 lines; svelte-check 0 |
| N1 | The urgent rule, pure | new `STORE/needs_you.py`, `store/tests/jobs/test_needs_you.py` (rule part) | MEDIUM | `is_open`, `check_handle`, `trim` tables | pytest green |
| N2 | Per-item state on the update | `STORE/updates.py` (`handle`, `needs`, trim, fsync, log) | HIGH (writes the person's data file; trim change; restart safety) | restart, trim and compatibility tests | pytest green; file mode 0600; old-file test green |
| N3 | Routes | new `STORE/updates_routes.py`, `server.py` dispatch and docstring | MEDIUM (edge validation) | route tests with plain errors | pytest green; `scripts/typecheck.sh` baseline not grown |
| N4 | UI service and pure rules | `updates.service.ts`, new `UI/utils/needs-you.ts`, `home-brief.ts`, `home.service.ts` | MEDIUM | `needs-you.test.ts`, extended `home-brief.test.ts` | vitest unit green |
| N5 | The Needs you row | new `NeedsYouCard.svelte`, `HomeNeedsYou.svelte`; `HomeTopics.svelte`, `HomeOverview.svelte` (wire only) | MEDIUM | client harness test (0, 4, Done, Later, 44 px) | client test green; svelte-check 0 |
| N6 | "Opened" everywhere | `home-open.ts`, `UpdatesList.svelte` `open()`, the notification-link path in `HomeOverview` `onMount` | MEDIUM (opening once must count from every door) | unit test: each door calls `handleUpdate(id, 'opened')` exactly once | vitest green |
| N7 | `/updates?needs=1` | new `NeedsYouList.svelte`, `routes/updates/+page.svelte` | MEDIUM | client test: the query shows only open urgent items and has a "Show all updates" link | client test green |
| N8 | Screenshots and e2e | new `desktop/test/needs-you.mjs` | MEDIUM | the script fails on main (no row) | all checks ok at 1440 and 390, both modes; PNGs read and attached to the PR |

Order: N1, then N2, then N3 (store, one builder). N0 runs alongside them. Then N4, N5, N6, N7 (N6 and N7 may run together). N8 last.

Stale copies these slices update:
- `updates.py` docstring and `server.py` route list (N2, N3);
- `HomeOverview.svelte` header comment ("Catch up" now has Needs you) and `HomeTopics.svelte` header (N5);
- the `TopicCard` hint text, if wording changes (N5).

## 8. Risks

- **Trim change loses data.** Covered by the N2 tests and the 50 cap. The Opus review checks that a Clear still deletes.
- **Duplicate cards** (an urgent item in both Needs you and Catch up, or in Needs you and For you). One rule each (3.2), with unit tests.
- **Opening in one place but not another** (notification, Updates page). N6 lists every door, with a test per door.
- **An older store** without the route: the row hides. The desktop app's stale-build prompt asks to restart the store.
- **Clock skew or daylight saving for Later.** Absolute epoch times; the daylight-saving unit test.

## 9. Open questions for the maintainer (each has a default; none blocks building)

1. **Later:** tomorrow 08:00 (default) or next Catch me up?
2. **Mark all read:** should it also clear urgent items? Default: no; Dismiss and Clear do.
3. **Name:** "Needs you" inside Catch up, next to the existing "For you" section. Default: keep the board's wording.
