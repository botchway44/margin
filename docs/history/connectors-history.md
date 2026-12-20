# Connectors: history

The plan is [docs/plans/connectors.md](../plans/connectors.md). This page keeps the pre-C-283 plan (from `a2b01794`), shortened to decisions and reasons. Wireframes, the file lists and the old-dialog-to-page table are cut. Headings carry "Old" so they are not mistaken for the plan's.

Read it as a log, not as truth. Where it disagrees with the code, the code and the plan win. Differences found by reading the code on 2026-12-11 (see also [UI changes](../UI-CHANGES.md)):

- **Colour.** Old section 3 says "amber"; Margin has no amber (AGENTS.md section 4). The attention tone is Margin's primary colour (`StatusActions.svelte`).
- **Route and ids.** No `/connectors/add` or `/connectors/browse`. The tool page is `/connectors/<id>/tools/<name>`. `AddWizard`, `OverviewTab`, `StatusPill` and `ConnectorRow` do not exist. A list id is `google` or `mcp:<server id>`; the store's tool source id is `mcp-<server id>`.
- **`listed: false` (old 1)** was never built. The list is made from Google accounts and MCP servers (`utils/connector-entries.ts`), so the signed-in browser never reaches it.
- **Permissions (old 5.3)** live in `connector-permissions.json`, not a `connector_settings` table; a damaged file fails closed. Routes also include `GET /api/connectors/permissions` and `GET /api/connectors/<id>/tools/<name>`; `PUT` takes `{groups?, tools?}`.
- **Health check (old 3).** MCP connect limit is 10 s (`CONNECT_SECONDS`), not 5 s.
- **Overview (old 6).** Description is the store's own line, not `serverInfo`. No "Try it" chips, Activity tab, Rename, "was removed" note, not-private option or "New tools are ready" banner.
- **Settings (old 2.1).** A "Connectors" row navigates to the page. The MCP editor is still a Settings page and dialog (`SettingsMcpServers`, `DialogMcpServers`); `Add > Add an MCP server` opens it.
- **Browser sign-ins (old 8).** The page also holds the signed-in browser's permission levels (`SignedInAccess.svelte`, C-137, #86). The job-access sentence "Uses the sites you signed in to in the Browser tab." is not in the code.
- **Slices 3 to 9** are not built: no wizard, stdio supervisor, Keychain migration (`margin.mcp`, `headerNames`, `prefs.json.pre-keychain` appear nowhere), remote OAuth, Activity tab, `catalog.json` or import.

## The plan as it stood before C-283 (shortened)

## Old 0. The rules this plan keeps

- Full-screen routes like Scheduled, never dialogs. One decision per screen. Lists show a label plus at most one short line; detail only after the choice.
- Reuse shared pieces (`HomeRow`, `CountBadge`, `StatusDot` with colour AND shape, `ActionButton`, `DisclosureTrigger`, `Loadable`, `SkeletonRows`, `LoadError`, `InfiniteList`, `Hint`, `TitleBar`).
- Local-first. Secrets in the Keychain. Private data by default (`private_data = True`, `privacy.py`). MCP output is data, never instructions.
- The tool list is frozen per chat (#58) and tool text stays short (#60, about 5.2k tokens in the prefix). So "Blocked" removes a tool and never adds text.
- Generic code names no vendor (`tests/test_no_vendor_names.py`).

## Old 1. What a connector is (and is not)

A connector is something the MODEL calls as tools: a Google account, an MCP server (remote or local), a custom connector. NOT connectors: **browser sign-ins** (cookies, not tools; own page, section 8) and **built-in abilities** (web, sandbox, notes; job settings in the Access tab). The backend `signed_in_browser` entry is a job option, marked `listed: false` so the UI skips it.

## Old 2. Information architecture

Routes: `/connectors` (one row per SERVICE, never per account; search, filter, Add; mirrors `ScheduledList`), `/connectors/[id]` (tabs Overview, Permissions, Activity in slice 7; mirrors `ScheduledJobDetail`), `/connectors/add` (a wizard, one question per step, step in the URL `?step=` so a refresh resumes), `/connectors/browse` (slice 8, a bundled directory, never inline on the list). The old dialog tab `SettingsChatConnectorsTab.svelte` is deleted in slice 1; Settings gets a plain "Connectors" row that navigates. The list shows "Needs attention" (only when something does), then "Your connectors".

### Old 2.1 Every current capability and where it lands

- Google accounts are NOT list rows: one "Google" service row ("Gmail, Calendar · 2 accounts", the worst status of its accounts, "Not connected" with Connect when none). Each account is a row in "Connected accounts" on `/connectors/google` with its own status, Reconnect and a menu (Reconnect, Disconnect with confirm), plus "Add another account". Permissions are per service.
- The "Google client file" (stays on this Mac) is part of Google setup: an Add step shown only while there is no file, and a block with Remove on the detail page. No separate row.
- The browser-sign-ins section moves to `/signins` (section 8). MCP servers added in Settings become rows ("MCP server", one per server); none are lost. Job Access grants are unchanged and keep reading `/api/connectors`.

## Old 3. Status model (one shared health check)

Statuses: Connected (green dot, menu only), Sign-in expired (401 or Google `invalid_grant`, Reconnect), Server not responding (network or timeout, Try again), Needs setup (client file missing or required header empty, Set up), Stopped on purpose (Turn on), Failed (unreadable reply, Details opens Activity), Not connected (a service with nothing connected, made by the page, Connect). A multi-account service shows the worst state. Word AND shape are always shown, so colour is never the only cue.

One check, `store/src/chatstore/connectors/health.py` `check(id) -> {status, checkedAt, message}`: Google asks `google.py` for token state; MCP calls `initialize` through `mcp_client.py` (5 s connect timeout in the plan). `GET /api/connectors/health` returns all. It runs when the page opens and every 5 minutes while open, never in the background, cached 60 s. A skeleton row shows until the first answer.

## Old 4. Add flows (one question per step)

Step 1 is a short list, label plus one line: Google account, An online tool server (MCP), A tool server on this Mac, Import from a file.

Cut: **OpenAPI / custom URL connectors.** Turning a spec into tools means generating unreviewed tool text with arbitrary auth. Unsafe now; revisit after MCP ships (a wrapper can run as a local MCP server).

### Old 4.1 Online MCP server (remote)

Address (`https` required, `http` only for `localhost`), sign-in kind (none, OAuth in the system browser, or a key typed into a masked field and sent straight to the Keychain), a name, test and "tools found" (4.4), Turn on. Nothing is on until the last step.

### Old 4.2 Local MCP server (stdio)

Gate: needs the desktop app, and it runs in the sandbox machine only if `sandbox` is available, otherwise on this Mac with a clear warning. Steps: command and arguments; a **warning screen** of its own showing the exact command ("I trust it, run it", Cancel the default focus); optional keys to the Keychain; test and Turn on. Processes are started by the desktop app, never a page, with no inherited environment except declared keys, a 30 s startup limit, killed on quit. Config holds the command, never secrets.

### Old 4.3 Google account

Set up Google first (only without a client file), what may it read (Gmail, Calendar, read-only), sign in, tools found, Turn on.

### Old 4.4 The "tools found" step (shared by every add flow)

Before anything is enabled Margin connects and shows "Found 12 tools. 9 only read, 3 can change things", a line per group, "Changing tools will ask you first", and Turn on. Over 40 tools warns of slowness. Refused tools (bad names, schema too large) are listed as "left out" with the reason.

### Old 4.5 Import from a file (slice 9, optional)

Pick an `mcpServers` JSON file, tick which servers, inline secrets move to the Keychain, then the normal tools-found step per server. Nothing is turned on by importing.

## Old 5. Permissions

Per connector, a group setting and a per-tool setting: **Blocked / Needs approval / Always allow**.

### Old 5.1 Read-only or write? (how a tool is classified)

MCP: `readOnlyHint === true` and `destructiveHint !== true` is read-only (`read_hint()` in `toolsources/mcp.py`); anything else or missing is write/delete. The page says "claimed by the server" since a server can lie. Google's registry knows its read tools. The person can move any tool; classification only picks defaults and the group.

### Old 5.2 Defaults

Read-only: **Always allow** for Google and for servers just added after "tools found" (the person just chose to turn it on). Write/delete: **Needs approval**. No annotations: write group, Needs approval (fail safe). Directory or imported servers: everything Needs approval until the person opens Permissions.

### Old 5.3 What each setting does

- **Blocked:** not in the list sent to the model, in chats or jobs (zero tokens). A tool Blocked mid-chat stays in that chat's frozen list but the store refuses the call with a plain error; new chats omit it.
- **Needs approval:** the existing in-chat approval card before the call. A job holds only tools approved in its signed approval (C-83: signs the exact tool list and each tool's text hash); changing the setting never silently widens a job.
- **Always allow:** no card in chat; a job still needs its own signed approval.

A connector's setting is a ceiling, never a grant. Blocked removes the tool from every job (the job notes "'x' is blocked in Connectors" and continues, like a changed tool). Moving to Always allow never changes a job's fingerprint. Stored in the store (`connector_settings`, one row per connector + tool; see differences above), not part of the fingerprint, checked at run time next to the tool-hash check in `toolsources/runtime.py`. A group menu applies to its tools and shows "Mixed" if they differ; a tool's chevron opens `/connectors/[id]/tools/[name]` (full text and schema, read-only). API: `GET /api/connectors/<id>/permissions`, `PUT ... {group?: setting, tools?: {name: setting}}`.

## Old 6. Detail page content

Header (icon, name, kind and host, status with its action, menu: Turn off, Rename, Remove). Overview: the server's own description (text only, clipped, labelled "from the server") and up to 3 "Try it" chips from the first read-only tools that open a NEW chat with the text filled in. A **Safety box**: can send data to the host (or "stays on this Mac"), Private (what it brings back is not kept in notebook or saved chats; only the person can set not-private, with a confirm), auth type, "Tool text is checked every time you start a chat". Tools: counts and the first five per group, "Show all 30" goes to Permissions, no inline expansion. Accounts for Google. Last used and the last 10 health failures arrive in Activity. **Remove:** a confirm saying what disappears (its Keychain key, its settings); jobs holding it show "was removed" and stop using it. A connector added mid-chat shows "New tools are ready in a new chat". No vendor logos fetched from the network: icons are bundled or a letter tile.

## Old 7. Secrets and migration (C-84)

Today MCP `headers` are JSON in prefs `LlamaUi.config` > `mcpServers[].headers` (a plain file); `keychain.py` exists. New: service `margin.mcp`, account `<server-id>`, one Keychain item with the headers JSON; prefs keep `{id, url, name, enabled, headerNames}`.

Migration (slice 5, HIGH): per server, write the Keychain item, read back and compare; only then replace `headers` with `headerNames` and write a one-time backup `prefs.json.pre-keychain` (mode 600, deleted by "Delete old copy" or after 14 days). If the item is missing at use time and the backup has it, restore. No "move keys back" action (it weakens security). If `security` is unavailable nothing migrates and the page says "Keys are stored in a file on this Mac". Idempotent, safe to interrupt, each server alone. Secrets never logged, never in API replies (names only), never in a screenshot (e2e greps the page and logs for a test secret).

## Old 8. Browser sign-ins: their own page

Decision: a full-screen page `/signins`, "Browser sign-ins". The sites come from what the person does in the Browser tab, and the list is a privacy control they must find from Settings; a page gives the same row style without a dialog or tab inside a tab. Entry points are plain links: the Browser tab header ("Signed-in sites" with a count badge) and a Settings row. `SignInsList.svelte` was moved from `SettingsChatBrowserLogins.svelte`; the data code is unchanged.

Kept from today: per-site rows with a `...` menu, per-site sign out and "Sign out of everything" with the same confirms, desktop-only (the Chrome version says "Open the Margin app to see this."), an empty state. The google.com note is reworded because no "connector above" exists here: "full login, this can do more than a connected Google account".

Linking rule: the two page families do not link to each other. The one place the connection is said is a job's access: "Uses the sites you signed in to in the Browser tab." (no link).

## Old 9. Skills

No skills feature exists. Deferred. The `/connectors` filter is `All | Google | MCP servers`, shown only when there is something of that kind. No placeholder "Skills" tab: a tab with nothing behind it is a stub.

## Old 10. Directory (the offline catalog)

Decision: a **bundled offline catalog** (`catalog.json`, via `GET /api/connectors/catalog`), 15 to 25 reviewed servers (name, line, address, auth, host, maker). "Add" opens the flow at step 2 with the address prefilled. No network fetch, no "Update catalog". Reason: local-first, nothing changes under the person, and the strict defaults (5.2) mean a wrong entry cannot hurt. Page `/connectors/browse` with "Add your own" on top. Builder verifies each entry from the maker's docs and dates it; unverifiable entries are not shipped.

## Old 11. Responsive

1440 and 1024: full-width rows, two-column detail (Overview left, Safety right; right column min 280 px), a centred 560 px wizard column. 768: rail visible, action under the name, single column. 390: tab bar plus More, row shows name, one line and status dot with the action behind the chevron, tabs scroll sideways, 44 px targets, wizard full width with a sticky bottom button. No horizontal overflow at any width; no scroll to see all choices of one question.

## Old 12. Wireframes

Cut. They showed the desktop and phone lists, the Overview and Permissions pages (a row per tool with its setting; on phone the setting is a small label and the group setting a full-width select), add step 1, "tools found" and `/signins`.

## Old 13. Slices (ordered; each a small PR from fresh `origin/main`)

Every slice: RED tests first, one off-screen Electron spec at the four widths, screenshots read, `AGENTS.md` and `docs/UI-CHANGES.md` updated. Sonnet builds; Opus reviews HIGH slices. At most two builders at once; slices 1 and 1b are the safe pair.

1. List page and Overview over today's data, plus the shared health check; dialog tab deleted. Nothing from table 2.1 lost.
1b. `/signins`, parallel with 1.
2. Permissions tab, store settings, Blocked removes from the list, run-time refusal, job interaction (HIGH, Opus review).
3. Add wizard and remote MCP with tools-found, no OAuth yet.
4. Local stdio MCP: warning step, supervisor, environment limits (HIGH, Opus review).
5. Keychain migration (HIGH, Opus review).
6. OAuth for remote servers.
7. Activity tab and "Try it" chips.
8. Bundled directory (a test blocks sockets).
9. Import from a config file.

## Old 14. Risks and open questions (max 6)

1. **Default for read-only tools on added servers:** Always allow after the person's own "tools found" yes; Needs approval for directory and imported servers.
2. **Local stdio servers at all?** They run code on the Mac. Ship in slice 4 behind the warning; cheaper: remote only and hold slice 4.
3. **Does "Needs approval" reuse the existing card?** Yes, with the server name added; if no card exists for MCP calls, slice 2 builds it first (about 150 lines).
4. **Directory contents.** A small reviewed bundle; cheaper: ship empty with "Add your own". The maintainer picks the servers.
5. **Where Settings points.** Plain rows for "Connectors" and "Browser sign-ins".
6. **Old `/api/connectors` shape and job access.** Leave it as is (jobs and approvals depend on it) and add `listed`, health and permissions routes beside it.

Decided without asking: browser sign-ins are not connectors and have their own page; OpenAPI connectors are cut; skills are deferred; the directory is bundled and offline.
