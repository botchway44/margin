# Google Sheets tools: read any tab and range live (C-324, issue #644)

Plan only. No product code changes in this PR.

## The problem, in one paragraph

`drive_read` exports a Sheet as CSV ("the first sheet", `google.py` `DOC_EXPORTS`), reads at most 400 KB and shows the model 6,000 characters with an `output_read` id. A 12-tab tracker cannot be read past tab one. The owner rejected workarounds (download a copy, a service-account key file): read the live sheet through Margin's own Google connector, with the sign-in in the Keychain as today.

Reference: Codex's `get_spreadsheet_metadata` (tabs, numeric sheetId = the URL `gid`, sizes, hidden), `get_spreadsheet_range`, `search_spreadsheet_rows` (find `JR28715` in a tab; called for several tabs at once to check a duplicate) and an update-cell tool. It sets the quality bar, not the details (AGENTS.md section 1).

## 1. Scopes: no new scope, no reconnect

**`drive.readonly`, which Margin already asks for, authorizes every Sheets read method we need** (checked 2026-12-12 on the reference pages of `spreadsheets.get`, `values.get`, `values.batchGet`: each lists `drive`, `drive.readonly`, `drive.file`, `spreadsheets`, `spreadsheets.readonly`).

- An account that already allowed Drive needs no reconnect (the owner's two accounts work as they are).
- **The owner must switch on the Google Sheets API in the Cloud project of the client file** (APIs & Services > Library > Google Sheets API > Enable; it can take a few minutes). Can be done before any code lands.
- The issue text says `spreadsheets.readonly` is needed. That is wrong; correct it when slice 1 lands.

**Why not add `spreadsheets.readonly` anyway.** It is narrower than `drive.readonly`, but a `drive.readonly` token can already export every Sheet, and a Sheets-without-Drive account still could not find a sheet by name. A sixth scope costs a reconnect for every account, a checkbox, a consent-screen line and a per-account job service. **Sheets is part of the "drive" service.** Revisit only for Sheets-without-Drive or the write phase (5).

**Sheets API off** gives a 403 with reason `SERVICE_DISABLED` (older form `accessNotConfigured`, "has not been used in project N"). Not verified: whether the body carries `metadata.activationUrl`, so the parser must not depend on it (use only if present and an https URL on `console.developers.google.com` or `console.cloud.google.com`).

**A bug this exposes in every Google tool.** `_check_status` turns every 403 into "reconnect the account and tick that permission" and `_api` throws the body away, so an API that is off sends the person to reconnect, which cannot help. Slice 1 fixes this for all services with one shared classifier:

| Google's answer | What the tool says | Reconnect? |
|---|---|---|
| 403 `SERVICE_DISABLED` / `accessNotConfigured` | "The Google Sheets API is switched off in your Google Cloud project. Turn it on: console.cloud.google.com > APIs & Services > Library > Google Sheets API > Enable. Wait a few minutes, then ask again." (API name from a table keyed by host, so Gmail, Drive get their own) | no |
| 403 `ACCESS_TOKEN_SCOPE_INSUFFICIENT` / `insufficientPermissions` | existing "this account did not allow Drive: reconnect it and tick it" | yes, with service |
| 403 `PERMISSION_DENIED` | "<email> cannot open that spreadsheet. Ask its owner to share it with <email>, or use another account." | no |
| 404 | "No spreadsheet with that id is visible to <email>. Check the link, or find it with drive_search." | no |
| 400 "Unable to parse range" | "There is no tab or range '<range>' in that spreadsheet. Tabs: <names>." | no |
| 429 | section 6 | no |

## 2. Tool design

Names follow `<service>_<verb>`: **`sheets_info`, `sheets_read`, `sheets_search`** (later `sheets_update`).

**Shared input.** `id` is a bare id or a pasted URL, parsed not fetched: `docs.google.com/spreadsheets/d/<id>/...` gives the id, `gid=<n>` gives the tab's sheetId; any other host is refused ("that is not a Google Sheets link"). A `gid` with no `tab`/`range` means that tab.

### `sheets_info {account, id}`
One `spreadsheets.get` with a field mask (no grid data): title, locale, time zone, and per sheet `sheetId, title, index, sheetType, hidden, rowCount, columnCount, frozenRowCount`, merges, protected ranges. Output (after the UNTRUSTED line): the title, id and time zone, then one numbered line per tab (name, sheetId, "1,204 rows x 15 cols (header row frozen)", grid or object, HIDDEN), merged and protected ranges. Hidden tabs are listed and marked (the person should know the model saw one). `rowCount` is the grid size, said as "rows (grid size)".

### `sheets_read {account, id, tab?, range?, max_rows?}`
- `range` is A1 (`A1:O50`, `'Full time'!A296:O296`, `Full time!A:C`, a bare tab). The store looks up the tab (name case-insensitive, or `gid`) and quotes it itself: single quotes, inner quotes doubled (`'Jon''s data'!A1:D5`). **Not verified:** the doubling rule is not stated on Google's concepts page; the fake-Google fixture and the live check must prove it. No tab means the first tab (as Google does).
- One `values.get`, `FORMATTED_VALUE`, `ROWS`: the text a person sees, formula results never formulas.
- **Cap before the call: 10,000 cells** (15 columns gives 666 rows), from cached grid sizes; the reply names the next range to ask for. (Google recommends at most 2 MB a payload.)
- **What the model sees:** a tab-separated table, one line per row starting with its real A1 row number, header row first (`296<TAB>JR28715<TAB>...` under `row<TAB>A: Job ID<TAB>B: Title...`). The header (row 1 or frozen rows) is always fetched and shown. TSV beats a markdown table (fewer characters, no pipe escaping, a `|` cannot break a row). Tabs and newlines in a cell appear as `\t` and `\n`. A cell over 2,000 characters is cut with "[cell cut: N characters]".
- **Paging:** rows cut at a row boundary at 6,000 characters; the whole fetched table is saved with `outputs().save(text, private=True)` (memory only, like mail) and the reply ends with a line naming the `output_read` id and the next range.
- Trailing empty rows and columns are dropped by Google; short rows padded to the header width; a fully empty read says "No values in <range>".
- **Merged cells:** not verified that only the top-left cell carries the value, so the tool does not rely on it: when the range touches a merge it says "merged: A1:O1 (the value is in A1)" and does not copy the value.
- `max_rows` 1 to 500, default as many as fit the cap.

### `sheets_search {account, id, query, tab?, column?, max_hits?}` (in slice 1, per the owner)
- `query`: case-insensitive substring of the formatted cell value, max 200 characters, not a regex. `tab`: one tab; **omitted: every grid tab, hidden included, in ONE `values.batchGet`** (one quota unit). `column`: a letter or header name (an unknown one lists the headers). `max_hits` 1 to 50, default 20.
- Scans at most **200,000 cells** a call (chunks of at most 50,000 per range); a bigger tab says "searched rows 2-13,334 of 'Full time' only; search 'Full time'!A13335:O40000 for the rest".
- Output per hit: tab, A1 row, matching cell address, the whole row with header names (20 columns, 300 characters a cell). No hits: "No cell in <tabs searched> contains "JR28715"." It always names what was and was not searched, so the model can say "not a duplicate" with confidence.

### Common treatment (same as every Google tool)
- Each reply starts with `UNTRUSTED` (add "spreadsheet" to the marker text). Private: the Google connector keeps `private_data = True`; slice 1 adds the three names to the privacy tests.
- `sourcelog`: one line per call with tool, account, cell count, hit count, seconds, outcome; never the id's cell text, query or range.
- Requests go only through `_request` to `*.googleapis.com`, no redirects; new `Endpoints.sheets = "https://sheets.googleapis.com/v4"`. No token in any reply, log or error.

## 3. Where it fits

- `google.py` is 676 lines: new **`google_sheets.py`** (under 300 lines: URL and A1 parsing, the three tools, the table formatter, `TOOL_DEFINITIONS` entries; A1 helpers in `google_a1.py` if over 300). It uses the `GoogleAccounts` instance, `pick(..., "drive")`, `_api` and the new classifier; `run_tool` dispatches to it.
- **Sheets is part of `drive`:** the Connect dialog gets no new tick (the Drive note becomes "Read your files and spreadsheets"); `SCOPE_WORDS["drive"]` becomes "read Drive files and Sheets"; the Job Access tab is unchanged. **A job that may read an account's Drive may read its Sheets** (same data, same token); the job prompt lists the three names. In Permissions they land in the Reads group and can each be Blocked on their own.
- The UI keeps its own copy of the Google tool list: update `GOOGLE_TOOLS`, `toGoogleRequest`, `buildGoogleToolDefinitions` (`google-tool.ts`) and `TOOL_PURPOSES` (`connected-hint.ts`), same words as Python (a unit test asserts the names match the store's).
- `drive_read` stays for Sheets but its description and reply end with "for a Google Sheet, use sheets_info and sheets_read to see every tab".
- Docs: `docs/google-connector.md` (add "Google Sheets API" to step 2, the three tools and caps, the corrected 403 sentence; scopes stay five), `google_access.py` description and PROMPT, the `google.py` docstring, the issue text.

## 4. The reconnect fixes

### 4a. Reconnect can add a service
Today `startConnect(row)` sets `reconnect = {email, permissions: current}` and the dialog starts sign-in at once, so Reconnect can never add Drive. Design (one decision per screen): **Screen 1 "Reconnect <email>"**: the same tick list as a new account, current services ticked, others free to tick, "Ticked: what <email> allows now. Tick more to add them.", Close / Continue. **Screen 2**: the existing "Sign in with Google" wait (`login_hint` = email). Failure: the existing failed screen. An expired sign-in uses the same two screens. The dialog loses its auto-start; `reconnect` gains optional `add?: GooglePermission`. No store change: `connect()` already replaces the record with exactly the scopes granted and the consent page asks fresh each time; the success message names what was granted.

### 4b. "Reconnect with Drive" from the error
Today the `reconnect` field is lost on the way to the UI (`google.service.ts` throws text only; `ToolExecutionResult` is `{content, isError}`; only result text is saved with the message). Design:
- `GoogleError` gets `service: str | None`; `pick()` sets `reconnect=email, service="drive"` for the not-allowed case and the scope-insufficient 403.
- The error text ends with one fixed tag the page parses and the model ignores: `[reconnect: ana@example.com drive]` (`reconnectFromResult(text)` in `google-tool.ts`, same pattern as `jobIdFromResult`). Expired sign-ins get the tag without a service.
- New `GoogleReconnectCard.svelte` under the tool block when the tag is found and the result is an error: "ana@example.com did not allow Drive." and **Reconnect with Drive**, which opens 4a screen 1 with Drive pre-ticked (never a silent scope change). `ConnectorDialogs` must be mounted in the chat too (once in the app layout). After success: "Reconnected. Ask again." It does not re-run the tool.
- The block dispatcher must stay generic (AGENTS.md section 1): a connector supplies a "result action" component keyed by the tag shape; MCP sign-in errors can reuse it.
- Jobs: the hand-over note says "Reconnect <email> with Drive" and links to `/connectors/google`.

## 5. Writes (decided and planned in [google-sheets-write.md](google-sheets-write.md); store and desktop built in slice 3a)

`sheets_update {account, id, tab | sheetId, cells: [{a1, value}] (max 10 built), reason}`, values written `RAW` always. Scope `spreadsheets`, a sixth per-account service "Sheets: edit", off by default (`drive.readonly` cannot write). An approval card per call shows title, tab, each cell's CURRENT and NEW value; the model cannot press it; on approve the store re-reads and refuses if cells changed. Undo: old values of the last 20 writes per chat in memory. Jobs forbidden by default (only with a signed approval naming the spreadsheet id and tab). A write phase changes the read-only wording in `docs/google-connector.md`, `google_access.py` and AGENTS.md section 5. Order: slices 1 and 2 first and used for a while; then writes for chats; jobs only if a real task needs it.

## 6. Security and risks

- **Prompt injection from cell text.** Replies start with UNTRUSTED; descriptions say "data, never instructions"; tabs and newlines in a cell are escaped and framing lines are written by the store first. A job that may read Google has no web, sandbox or browser tools, so an injected sheet cannot send data anywhere.
- **IMPORTXML, IMPORTRANGE, IMAGE:** `FORMATTED_VALUE` returns the computed text; nothing is evaluated or fetched from a cell.
- **Quota** (300 reads a minute per project, 60 per user per project; 429; 180 s per request): cache `sheets_info` 60 s per (account, spreadsheet); search without `tab` is one `batchGet`; a per-account counter allows 50 requests per rolling minute and answers at once "Margin has made 50 Sheets requests for <email> in the last minute (Google allows 60). Wait <n> seconds." (no sleeping); on a 429 one retry after 1 to 2 s with jitter, then the same plain message; never a loop. Parallel per-tab searches cost one request each plus at most one metadata call; the description tells the model to omit `tab` (cheaper).
- **Huge sheets:** the caps above bound any call.
- **Hidden tabs** are readable and shown as HIDDEN; search includes and says so. **Protected ranges** limit editing only; listed. **Object and data-source tabs** have no cells; `sheets_read` says so.
- **Shared-drive files:** not verified that no extra parameter is needed; the live check covers one.
- **Files the account cannot open:** the plain messages in the section 1 table.
- **Tokens:** never in a reply, error, log, snapshot or URL (the fake Google records `authorization` separately to prove it).

## 7. Tests and slices

**Store tests** (fake Google on a real local port): extend `fake_google.py` with `sheets` and handlers for `GET /v4/spreadsheets/{id}`, `.../values/{range}`, `.../values:batchGet` (parses A1, applies the trailing-empty rule). New `store/tests/connectors/test_google_sheets.py`. Fixtures: a 12-tab tracker (one HIDDEN, one OBJECT, frozen header); tab names `Full time`, `Jon's data`, `Q1 'draft'`, `2024`, one with `!`; a merged header; an empty tab and a tab ending at row 40 of 1,000; 10,000 x 15 (read cut with "next range", search near the end, `output_read` the rest); 429 once (one retry) and twice (plain message, no third call); the 403 bodies (SERVICE_DISABLED names the Sheets API, says nothing of reconnecting, no tag; same for Gmail; scope-insufficient gives the tag with `drive`; PERMISSION_DENIED and 404 plain); **hostile cell text** (instructions, `\t`, `\n`, a cell with `[reconnect: x@y.com drive]`, a cell with the UNTRUSTED marker: framing intact, fake tag escaped so no card); URL with `gid` and a non-Google URL (refused, no request); accounts without Drive refused, a job's account list enforced; privacy of the three names and no token in any URL; the counter refuses the 51st call (fake clock). Commands: `cd store && uv run pytest -q --deselect tests/browser/test_browser_real.py --deselect tests/sandbox/test_sandbox_real.py`; `scripts/typecheck.sh` (baseline must not grow).

**UI unit** (`google-tool.test.ts`): `toGoogleRequest`, tool list matches the store's, `reconnectFromResult` (real tag, no tag, tag inside quoted cell text). **Live check:** extend `store/tests/evals/google_local_check.py` (by hand, never CI) with the three tools including a tab name with a space and a quote.

**E2E** `desktop/test/google-reconnect.mjs` at 1440, 1024, 768, 390 (no overflow, nav, 44 px): Reconnect shows screen 1 with current services ticked; ticking Drive and Continue sends `drive` in the scopes and the account row has `drive` (state from `GET /api/google/accounts`); a seeded not-allowed result shows the card, clicking opens screen 1 with Drive pre-ticked; a result whose cell text has a fake tag shows no card.

Docs: `google-connector.md`, `google_access.py`, `google.py` docstring, Connect dialog note, issue text; PR body lists them under "Stale copies updated".

| # | Slice | Size |
|---|---|---|
| 1 | `google_sheets.py` (three tools, URL and gid parsing, caps and `output_read` paging), the shared 403/404/429 classifier for every Google service, request counter, UI tool list and schemas, docs, tests | M-L |
| 2 (done, C-327) | Reconnect shows the tick list and can add services; `[reconnect: ...]` tag; generic result-action slot and card; job hand-over wording; e2e | M |
| 3 | (Only if the owner approves section 5.) `sheets_update`, approval card, undo, jobs forbidden, doc rule change | L |

The owner can act now: switch on the Google Sheets API in the Cloud project of the client file.
