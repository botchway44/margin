# Connectors: history

The plan is [docs/plans/connectors.md](../plans/connectors.md). This page keeps what the plan used to hold and no longer needs in the way: the long design text of every section, the table of what each old dialog row became, the wireframes (old section 12), and the slice list with its sizes.

Everything under "The plan as it stood before C-283" is copied word for word from the plan on main at a2b01794, from "0. The rules this plan keeps" to the end. Only the heading words changed: each heading got the word "Old" in front, so it cannot be mistaken for a heading of the plan. The old title, status line, risk line and the two owner quotes at the top are not copied: the quotes and the risk line are in the plan unchanged, and the status line ("partly built", "not verified which other slices are open") is replaced by the per-slice status in the plan. The plan rewrote sections 0 to 14 in place, shorter. Every fact in the old text is in the plan or on this page (a script compared the backticked names, C-numbers, PR numbers and the owner quotes on 2026-12-11).

Read the old text as a log, not as the truth. Where it disagrees with the code, the code and the plan win. The differences found on 2026-12-11, by reading the code, the tests and [UI changes](../UI-CHANGES.md), are listed first. The wireframes were not re-checked against the built pages.

## Where the code differs from the old text (checked 2026-12-11)

- **Colour.** Old section 3 says "amber triangle" and "amber ring". Margin has no amber (AGENTS.md section 4). The attention tone is Margin's primary colour (`StatusActions.svelte`).
- **Route and ids.** There is no `/connectors/add` or `/connectors/browse`. The tool page is `/connectors/<id>/tools/<name>`. The files `AddWizard`, `OverviewTab`, `StatusPill` and `ConnectorRow` named in old section 2 do not exist. A list entry id is `google` or `mcp:<server id>`, and the store's tool source id is `mcp-<server id>`.
- **`listed: false` (old section 1).** Never built. The list is made from Google accounts and MCP servers (`utils/connector-entries.ts`), so the signed-in browser connector never reaches it.
- **Where permissions live (old section 5.3).** In `connector-permissions.json`, not a `connector_settings` table. A damaged file fails closed. The routes also include `GET /api/connectors/permissions` and `GET /api/connectors/<id>/tools/<name>`, and `PUT` takes `{groups?, tools?}` where the old text said `{group?, tools?}`.
- **Health check (old section 3).** The MCP connect limit is 10 s (`CONNECT_SECONDS`), not 5 s.
- **Overview (old section 6).** The description is the store's own line, not the server's `serverInfo`. There are no "Try it" chips, no Activity tab, no Rename, no "was removed" note, no option to mark a server not private, and no "New tools are ready" banner.
- **Settings (old 2.1).** A "Connectors" row navigates to the page. The MCP editor is still a Settings page and a dialog (`SettingsMcpServers`, `DialogMcpServers`), and `Add > Add an MCP server` opens it.
- **Browser sign-ins (old section 8).** The page also holds the signed-in browser's permission levels (`SignedInAccess.svelte`, C-137, #86), which the old text does not mention. The job-access sentence "Uses the sites you signed in to in the Browser tab." is not in the code. The access row shows the connector's own description (`signed_in.py`).
- **Slices 3 to 9** are not built: no wizard, stdio supervisor, Keychain migration (`margin.mcp`, `headerNames`, `prefs.json.pre-keychain` appear nowhere in the code), OAuth for remote servers, Activity tab, `catalog.json` or import.

## The plan as it stood before C-283 (verbatim, headings only changed)

## Old 0. The rules this plan keeps

- Full-screen routes like Scheduled, never dialogs. One decision per screen. Lists show a label plus at most one short line; detail only after the choice.
- Reuse the shared pieces: `HomeRow` list rows (dividers, ROW_FILL hover), `CountBadge`, `StatusDot` (colour AND shape), `ActionButton`, `DisclosureTrigger` (chevron far right), `Loadable` / `SkeletonRows` / `LoadError`, `InfiniteList`, `Hint`, `TitleBar`.
- Local-first. Secrets in the Keychain. Private data by default (`private_data = True`, `privacy.py`). Output from MCP servers is data, never instructions.
- The tool list is frozen per chat (#58). Tool text stays short (#60), at most about 5.2k tokens in the prefix. So "Blocked" removes a tool from the list. It never adds text.
- Generic code names no vendor (`tests/test_no_vendor_names.py`).

## Old 1. What a connector is (and is not)

A connector is something the MODEL calls as tools: a Google account, an MCP server (remote or on this Mac), a custom connector.

NOT connectors, and never on these pages:

- **Browser sign-ins** (the sites you signed in to in Margin's Browser tab). They are cookies, not tools. They get their own page (section 8).
- **Built-in abilities** (web, sandbox, notes). They are job settings in a task's Access tab and stay there.
- The backend `signed_in_browser` entry in `connectors/` is a job option ("use my signed-in browser"). The list API marks it `listed: false` so the Connectors UI skips it.

## Old 2. Information architecture

| Route | Page | Notes |
|---|---|---|
| `/connectors` | Your connectors | Search, segmented filter, `Add`, rows. One row per SERVICE (Google, each MCP server), never per account. Mirrors `ScheduledList.svelte`. |
| `/connectors/[id]` | One service (`google`, `mcp:<server>`) | Tabs: Overview, Permissions, Activity (Activity arrives in slice 7). Mirrors `ScheduledJobDetail.svelte`. |
| `/connectors/add` | Add flow | A wizard. One question per step. Step is in the URL (`?step=`) so a refresh resumes it. |
| `/connectors/browse` | Directory | Slice 8. A bundled list. |

Files (ui/apps/chat/src): `routes/connectors/+page.svelte`, `routes/connectors/[id]/+page.svelte`, `routes/connectors/add/+page.svelte`, components in `lib/components/app/connectors/` (`ConnectorsList`, `ConnectorRow`, `ConnectorDetail`, `OverviewTab`, `PermissionsTab`, `AddWizard`, `StatusPill`), store `lib/stores/connectors.svelte.ts`, service `lib/services/connectors.service.ts`. The old dialog tab `SettingsChatConnectorsTab.svelte` is deleted in slice 1 (Settings gets a plain "Connectors" row that navigates to `/connectors`).

The list page, top to bottom: title, search, `All | Google | MCP servers` filter, `Add` button; then "Needs attention" (only when something does), then "Your connectors". Slice 8 adds a "Browse" row that navigates to `/connectors/browse`. The directory is never inline on the list.

### Old 2.1 Every current capability and where it lands

| Today (the dialog) | Lands |
|---|---|
| "Connect a Google account" in the Add menu | `/connectors/add`, step "What do you want to connect?" > Google account |
| Google account rows ("Google, Gmail, Calendar, read-only, connected 1 day ago") | NOT list rows. One "Google" service row on `/connectors` ("Gmail, Calendar · 2 accounts", status = the worst of its accounts, "Not connected" with a Connect button while it has none). Each account is a row in the "Connected accounts" block of `/connectors/google` |
| Account menu: reconnect, change permissions, disconnect | Service page: each account row has its own status, a Reconnect button when its sign-in expired, and a "..." menu (Reconnect, Disconnect with confirm); "Add another account" under the list; permissions tab (per service, shared by all its accounts) |
| Google permission choices (Gmail, Calendar, read-only) | Add step "What may it do?", then Permissions tab (the per-tool setting) |
| "Google client file: stays on this Mac" row, upload, remove | Part of Google setup: shown in the Add flow (step "Set up Google first", shown only while no client file) and on a Google connector's detail page as a "Google client file" block with Remove. The five-step checklist moves into that step. No separate list row. |
| "Filter connectors" box | Search on `/connectors` |
| "Needs reconnect" accounts | Status "Sign-in expired" with a Reconnect button |
| "Saved on this computer" footer | One plain line under the list |
| "Signed in through Margin's browser" section, per-site rows, "Sign out of everything", per-site sign out, "full login" note | Own page `/signins` (section 8). Not on the connector pages. |
| MCP servers added in Settings (`SettingsMcpServers.svelte`, prefs `LlamaUi.config` > `mcpServers`) | Rows on `/connectors` as "MCP server" (one per server). The Settings section becomes a navigating row to `/connectors`. Servers are not lost. |
| Job Access tab per-connector grants | Unchanged. The Access tab keeps reading `/api/connectors`. |

## Old 3. Status model (one shared health check)

| Status | Shape and colour | Meaning | Action |
|---|---|---|---|
| Connected | filled green dot | Last check passed | menu only |
| Sign-in expired | amber triangle | Token refused (401 / Google `invalid_grant`) | **Reconnect** |
| Server not responding | amber triangle | Network error or timeout | **Try again** |
| Needs setup | amber ring with dot | Google client file missing, or a required header empty | **Set up** |
| Stopped on purpose | hollow ring | The person turned it off | **Turn on** |
| Failed | red square | A reply the app cannot read | **Details** (opens Activity) |
| Not connected | hollow ring | A service with nothing connected to it yet (Google with no account). Made by the page, not by the store's check; not under "Needs attention" | **Connect** |

A service with several accounts shows the worst state of its accounts (Failed, Server not responding, Sign-in expired, Needs setup, Connected).

One health check: `store/src/chatstore/connectors/health.py`, `check(connector_id) -> {status, checkedAt, message}`. Google asks `google.py` for the token state. MCP calls `initialize` through `mcp_client.py` with the 5 s connect timeout. `GET /api/connectors/health` returns all of them. It runs when the page opens and every 5 minutes while open, never in the background when the app is closed. Result is cached 60 s (same as the tool listing). The list shows a skeleton row until the first answer. The word AND the shape are always both shown (`StatusDot` + words), so colour is never the only cue.

## Old 4. Add flows (one question per step)

Entry: `Add` goes to `/connectors/add`. Step 1 is a short list: label plus one line, nothing else.

| Choice | Line |
|---|---|
| Google account | Read your Gmail and Calendar |
| An online tool server (MCP) | Connect by its web address |
| A tool server on this Mac | Run a program here |
| Import from a file | Bring servers from another app's config |

Not built (cut, and why): **OpenAPI / custom URL connectors.** Turning a spec into tools means generating tool text we did not review, with arbitrary auth. It is unsafe to do well now. Revisit after MCP has shipped; an OpenAPI wrapper can itself be run as a local MCP server.

### Old 4.1 Online MCP server (remote)

1. "What is its address?" One field. Checked live: `https` required (plain `http` only for `localhost`, with a note).
2. "How does it sign you in?" Choices: No sign-in / Sign in with the service (OAuth in Margin's own system browser window) / A key or token. Only the chosen one shows its field. A token is typed into a masked field and goes straight to the Keychain. It is never shown again.
3. "What should we call it?" Pre-filled from the server's own name; the label is the person's.
4. **Test and "tools found"** (see 4.4).
5. Turn on. Nothing is on until this step.

### Old 4.2 Local MCP server (stdio)

Gate: needs the desktop app, and it runs in the sandbox machine only if `sandbox` is available, otherwise on this Mac with a clear warning.

1. "What command starts it?" Command + arguments, two fields. Example line, not a form wall.
2. **Warning screen**, its own step: "This runs a program on your Mac with your permissions. Only continue if you trust where it came from." Shows the exact command line. Button text "I trust it, run it" (not OK). Cancel is the default focus.
3. "Does it need keys?" Optional name/value pairs. Values go to the Keychain.
4. Test and tools found, then Turn on.

Server processes are started by the desktop app, never by a page; stdio processes get no inherited environment except the declared keys, a 30 s startup limit, and are killed when the app quits. The stored config holds the command, never the secret values.

### Old 4.3 Google account

1. (Only if no client file) "Set up Google first": the five-step checklist with an Upload button.
2. "What may it read?" Gmail / Calendar choices, read-only.
3. Sign in (the existing OAuth window). 4. Tools found (Gmail and Calendar tools, from the registry), Turn on.

### Old 4.4 The "tools found" step (shared by every add flow)

Before anything is enabled, Margin connects, lists the tools, and shows: "Found 12 tools. 9 only read, 3 can change things." Under that, one line per group ("Read-only (9)", "Can change things (3)") with a chevron to each group's list, and the sentence "Changing tools will ask you first." Button "Turn on". Servers with more than 40 tools show a warning: "A long tool list makes the assistant slower. You can block tools later." Tools the app refuses (bad names, schema too large) are listed as "left out" with the reason, from `tool_from_server` skipped notes.

### Old 4.5 Import from a file (slice 9, optional)

1. Pick a file (`mcpServers` JSON, the shape other desktop apps use). 2. "Which of these?" a checkbox list with name and address only. Anything with a secret inline is imported with the secret moved to the Keychain. Each import then runs the normal tools-found step one server at a time. Nothing is turned on by importing.

## Old 5. Permissions

Per connector, a group setting and a per-tool setting: **Blocked / Needs approval / Always allow**.

### Old 5.1 Read-only or write? (how a tool is classified)

- MCP: `annotations.readOnlyHint === true` and `destructiveHint !== true` means "read-only (the server says so)". This is what `read_hint()` in `toolsources/mcp.py` already computes (`READ_CLAIMED`). Anything else, or missing, is treated as write/delete. The page says "claimed by the server" in a Hint, since a server can lie.
- Google: the registry already knows which tools read (all read-only today).
- The person can move any tool to any setting; classification only picks defaults and the group.

### Old 5.2 Defaults

| Group | Default | Why |
|---|---|---|
| Read-only | **Always allow** for Google and for servers the person just added after "tools found" | The person just chose to turn it on; asking on every read makes the tool useless |
| Write / delete | **Needs approval** | Safe and usable. Nothing writes silently. |
| Tool with no annotations | Write group, Needs approval | Fail safe |
| Directory or imported servers | Everything Needs approval until the person opens Permissions | Cheaper, stricter default for things the person did not hand-pick |

### Old 5.3 What each setting does

| Setting | In a chat | In a scheduled job | Frozen list |
|---|---|---|---|
| Blocked | Tool is not in the list sent to the model | Same: never offered, cannot be granted | **Removed** (zero tokens). A tool Blocked mid-chat stays in that chat's frozen list but the store refuses the call with a plain error; new chats omit it. |
| Needs approval | The existing in-chat approval card appears before the call (same flow as other tool approvals) | A job holds only tools the person approved in the approval dialog (C-83: approval signs the exact tool list and each tool's text hash). "Needs approval" means a job can be granted the tool only through that signed approval. Changing the setting never silently widens a job. | In the list |
| Always allow | No card | Still needs the job's own signed approval to hold the tool. "Always allow" skips chat prompts only. | In the list |

Interaction rule with jobs: a connector's setting is a ceiling, never a grant. Blocked removes the tool from every job (the job notes "'x' is blocked in Connectors" on the person's list and keeps going without it, like a changed tool). Moving to Always allow never changes any job's fingerprint. Blocking and unblocking is stored in the store (`connector_settings` in the same DB as prefs, one row per connector + tool), is not part of the fingerprint, and is checked at run time next to the existing tool-hash check in `toolsources/runtime.py`.

Group menu applies to every tool in the group and shows "Mixed" if tools differ. The per-tool table shows name, one clipped line, a setting dropdown and a chevron. The chevron navigates to `/connectors/[id]/tools/[name]` (the tool's full text and schema, read-only).

API: `GET /api/connectors/<id>/permissions`, `PUT /api/connectors/<id>/permissions {group?: setting, tools?: {name: setting}}`.

## Old 6. Detail page content

- Header: icon, name, kind and host line, status pill with its action, `...` menu (Turn off, Rename, Remove).
- **Overview**: description from the server's own `serverInfo` / instructions (shown as text, clipped, never rendered as markup; labelled "from the server"). "Try it" chips (up to 3): generated from the first read-only tools' own titles ("Search my mail"); clicking opens a NEW chat with the text filled in (answering opens a chat). If the chat's frozen list lacks the tools, the chip's new chat has them.
- **Safety box**: "Can send data to <host>" (the URL host, or "stays on this Mac" for stdio), "Private: what it brings back is not kept in your notebook or saved chats" (the `private_data` flag, plain words; a server can only be set to not private by the person on this page, with a confirm), authorization type (No sign-in / Sign in / Key), "Tool text is checked every time you start a chat".
- **Tools**: counts and the first five rows per group, "Show all 30" navigates to the Permissions tab. No inline expansion.
- **Accounts** (Google): list with Connected state, Disconnect (confirm), Add another account.
- Last used, error history (last 10 health failures, plain sentences) arrive in Activity.
- **Remove**: confirm dialog saying what disappears (its key in the Keychain, its settings) and what stays (nothing else). Jobs holding it show "was removed" and stop using it.
- Mid-chat: if a connector is added while a chat is open, that chat shows "New tools are ready in a new chat" (existing banner).
- Everything is written as data the person owns: no vendor logos fetched from the network; icons are bundled or a letter tile.

## Old 7. Secrets and migration (C-84)

Today: MCP `headers` live as JSON in prefs `LlamaUi.config` > `mcpServers[].headers` (a plain file). `keychain.py` exists (`SecurityKeychain`, `MemoryKeychain`).

New: service `margin.mcp`, account `<server-id>`, one Keychain item holding the headers JSON. Prefs keep only `{id, url, name, enabled, headerNames: [...]}`.

Migration (slice 5, HIGH):
1. Copy: for each server with headers, write the Keychain item. Read it back and compare.
2. Only after the compare passes, replace `headers` in prefs with `headerNames` and write a one-time backup `prefs.json.pre-keychain` (mode 600, in the data dir, deleted by the person with "Delete old copy" on a Connectors notice, or after 14 days).
3. Reversible: if the Keychain item is missing at use time and the backup has it, restore; a "Move keys back to the file" action is not offered (it would weaken security), but the backup makes a rollback by hand possible.
4. If `security` is unavailable (tests, other machines) nothing is migrated and headers stay as they are; the page says "Keys are stored in a file on this Mac" with a Hint.
5. Idempotent and safe to interrupt: each server migrates alone.
`parse_servers` reads headers through a `Keychain` argument. Secret values are never logged, never in the API reply (the API returns names only), never in a screenshot (masked fields, the e2e greps the page and logs for the test secret).
Tests: round trip, interrupted migration, wrong-service keychain, backup mode 600, no secret in any API reply or log line.

## Old 8. Browser sign-ins: their own page

Decision: a full-screen page `/signins`, titled "Browser sign-ins". Reasons: the sites are made by what the person does in the Browser tab, so the entry belongs there; the list is also a privacy control the person needs to find from Settings; a page keeps the same row style and room for the "full login" note without a dialog or a tab inside a tab.

Entry points (each a plain navigating link, no inline list):
- Browser tab (`side-panel/LiveBrowser.svelte` header): "Signed-in sites" with a count badge.
- Settings: a "Browser sign-ins" row (replaces the section that sat at the bottom of the connectors tab).

Files: `routes/signins/+page.svelte`, `lib/components/app/signins/SignInsList.svelte` (moved from `SettingsChatBrowserLogins.svelte`; the data code, `utils/browser-logins.ts`, `parseLogins`, `loginLine`, and `window.desktop.browser.run('logins' | signout…)` do not change).

| Today | On `/signins` |
|---|---|
| Title and line "Pages you signed in to in Margin's Browser tab. Jobs marked signed-in can use these." | Page header and the same line |
| Per-site row ("roblox.com, 4 cookies, stays signed in until Jan 11, 2028") | Same row, same wording, `HomeRow` with `...` menu |
| Per-site "Sign out" with confirm | Kept, same confirm |
| "Sign out of everything" button and confirm | Kept, top right, same confirm |
| "full login (the connector above is read-only)" note on google.com | Reworded because there is no "connector above" on this page: "full login, this can do more than a connected Google account" (plain, no link) |
| Only visible in the desktop app | Same. In the Chrome version the page says "Open the Margin app to see this." |
| Empty list | "No sites yet. Sign in to a site in the Browser tab and it will show here." |

Linking rule: the two page families do not link to each other. The one place the connection is said is in a job's access: where the person chooses "use my signed-in browser", one plain sentence: "Uses the sites you signed in to in the Browser tab." (a job setting, no link to `/connectors`).

## Old 9. Skills

Margin has no skills feature today (grep of `store/src` and `ui/apps/chat/src` finds only a UI-guidelines `SKILL.md` for developers). Recommendation: defer. The segmented filter on `/connectors` is `All | Google | MCP servers` (the second and third only appear when there is something of that kind, otherwise just no filter). No placeholder "Skills" tab, because a tab with nothing behind it is a stub. Revisit after connectors ship.

## Old 10. Directory (the offline catalog)

Decision: a **bundled offline catalog**, a reviewed JSON file in the app (`store/src/chatstore/connectors/catalog.json`, loaded through `GET /api/connectors/catalog`), 15 to 25 well-known servers: name, one line, address, auth type, host, "By <maker>". It is read-only data shipped with the app; "Add" opens the add flow at step 2 with the address prefilled. No network fetch ever, no "Update catalog" (updates arrive with app updates). Justification: local-first, nothing changes under the person's feet, and the strict defaults (all Needs approval, 5.2) mean a wrong entry cannot hurt. Presented as a navigating page `/connectors/browse`: two-column cards on desktop, one column on phone, "Add your own" at the top so an empty or shrunk catalog is still useful. The entries and their addresses are verified by the builder from each maker's own documentation and recorded with the date; anything unverifiable is not shipped.

## Old 11. Responsive

| Width | List | Detail | Wizard |
|---|---|---|---|
| 1440 | Rows full width, status pill + action in the row, chevron far right | Two columns: Overview left, Safety box right | One question, centred 560 px column |
| 1024 | Same | Right column narrower (min 280 px) | Same |
| 768 | Rail visible; action button moves under the name | Single column, Safety box under tools | Same |
| 390 | Tab bar + More; row shows name, one line, status dot; action behind the chevron | Single column, tabs scroll horizontally if needed, tap targets 44 px | Full width, sticky bottom button |

No horizontal overflow at any width (`scrollWidth <= clientWidth`). Page needs no scroll to see all choices of one question.

## Old 12. Wireframes

Desktop list (1440):

```
Connectors                                   [Search...] [All|Google|MCP]  [+ Add]
-------------------------------------------------------------------------------
Needs attention (1)
 (!) Linear              MCP server    Sign-in expired    [Reconnect] [...]  >
Your connectors (3)
 (o) Gmail, Calendar     Google        Connected                    [...]  >
 (o) Notes server        MCP server    Connected                    [...]  >
 ( ) Local files         MCP server    Stopped on purpose  [Turn on][...]  >
-------------------------------------------------------------------------------
Browse the directory                                                       >
Saved on this computer
```

Phone list (390):

```
< Connectors              [+ Add]
[Search...]
Needs attention (1)
 (!) Linear                  >
     Sign-in expired
Your connectors (3)
 (o) Gmail, Calendar         >
     Connected
 (o) Notes server            >
 ( ) Local files             >
     Stopped on purpose
```

Detail, Overview (1440):

```
< Connectors
[icon] Linear                               (!) Sign-in expired [Reconnect] [...]
       MCP server, linear.example
[ Overview | Permissions | Activity ]
-------------------------------------------   ------------------------------
What it does (from the server)                Safety
 Look up and update issues.                    Can send data to linear.example
Try it                                         Private: not kept in notes
 [Find my open issues] [What changed today?]   Sign-in required
Tools                                         Last used  2 hours ago
 Read-only (9)    Show all >
 Can change things (3)   Show all >
Remove this connector
```

Detail, Overview (390): the same blocks in one column: header, tabs, description, Try it chips (wrap), Tools, Safety, Last used, Remove.

Detail, Permissions (1440):

```
< Linear                              [ Overview | Permissions | Activity ]
Choose what the assistant may do. Blocked tools are not even offered.
Read-only (9)                                     [Always allow v]
 search_issues   Find issues by text...           [Always allow v]  >
 get_issue       Get one issue...                 [Blocked      v]  >
Can change things (3)                             [Needs approval v]
 create_issue    Make a new issue...              [Needs approval v]  >
 delete_issue    Delete an issue...               [Blocked        v]  >
```

Permissions (390): each tool is a row: name, one clipped line, setting shown as a small label under it; tapping the row opens that tool's page (setting changed there). Group setting is a full-width select at the top of each group.

Add step 1 (desktop and phone are the same layout, one column):

```
< Back                                  Step 1 of 4
What is its address?
[ https://                              ]
 Starts with https. Ask the maker if you are unsure.
                                          [Continue]
```

Tools found:

```
Found 12 tools
 Read-only (9)             Only look at things     >
 Can change things (3)     Will ask you first      >
A long list slows the assistant. You can block tools later.
                              [Turn on]  [Not now]
```

Browser sign-ins (own page, `/signins`):

```
< Browser sign-ins                           [Sign out of everything]
Sites you signed in to in the Browser tab.
 roblox.com    4 cookies, stays signed in until Jan 11, 2028   [...]
 google.com    full login, this can do more than...             [...]
```

## Old 13. Slices (ordered; each a small PR from fresh `origin/main`)

Every slice: RED tests first (store pytest and vitest for the pure code), one off-screen Electron spec at 1440 / 1024 / 768 / 390 (no overflow, right nav, 44 px targets on touch widths, state asserted by testid), screenshots read by the builder, `AGENTS.md` and `docs/UI-CHANGES.md` updated. Builder is Sonnet; Opus reviews HIGH slices.

| # | Slice | Size | Parallel? | Definition of done |
|---|---|---|---|---|
| 1 | List page + detail Overview over TODAY's data (Google accounts, client file, MCP servers read-only). No new capability. Dialog tab deleted, Settings row navigates. | M, about 600 lines | alone first | Nothing from table 2.1 lost (a spec lists each row); `connectors.mjs` rewritten for pages; status from the shared health check (`health.py` + `GET /api/connectors/health` included here); old dialog spec removed |
| 1b | Browser sign-ins page `/signins` (section 8). | S, about 250 lines | **parallel with 1** (touches different files; only Settings row shared, so rebase) | Every row of the section 8 table covered; sign-out per site and all work against a throwaway browser profile; Browser-tab link shows count |
| 2 | Permissions tab + store settings + Blocked removes from list, run-time refusal, job interaction. | L, about 800 | after 1 | pytest: Blocked tool absent from frozen list and token-count not higher; job fingerprint unchanged by setting changes; read/write classification from annotations; a job holding a blocked tool notes it and continues. HIGH: Opus review |
| 3 | Add wizard + Add MCP (remote) + tools-found step, no OAuth yet (none or token, token to Keychain). | M | after 2 | Test on a local fake MCP server; nothing on until final step; refreshing resumes the step |
| 4 | Local stdio MCP: warning step, process supervisor, environment limits. | M | after 3 | Warning screen cannot be skipped; no inherited env; app quit kills the process; command shown exactly. HIGH: Opus review |
| 5 | Keychain migration (section 7). | M | can run beside 3 or 4 (different files) | Tests listed in section 7 pass; backup 600; no secret in logs or API. HIGH: Opus review |
| 6 | OAuth for remote servers (sign in with the service). | M | after 3 and 5 | Tokens only in the Keychain; refresh handled; "Sign-in expired" and Reconnect work end to end on a fake OAuth server |
| 7 | Activity tab (last used, error history), "Try it" chips. | S | after 1 | Chips open a new chat; history shows plain sentences |
| 8 | Bundled directory. | S/M | after 3 | Catalog has no network call (test blocks sockets); every entry verified and dated |
| 9 | Import from a config file. | S | after 3 and 5 | Secrets moved to the Keychain on import; nothing turned on |

At most two builders at once (read `tracker/concurrency.json`-style limit the maintainer last gave); slices 1 and 1b are the safe pair.

## Old 14. Risks and open questions (max 6)

1. **Default for read-only tools on added servers.** Recommend Always allow after the person's own "tools found" yes; cheaper default: Needs approval for everything on directory/imported servers (already in 5.2).
2. **Local stdio servers at all?** They run code on the Mac. Recommend ship in slice 4 behind the warning step; cheaper default: ship remote only and hold slice 4.
3. **Does "Needs approval" in chat reuse the exact existing card?** Recommend yes, with the tool's server name added. If a card does not exist for MCP calls today, slice 2 builds the card first (about 150 lines).
4. **Directory contents.** Recommend a small reviewed bundle (15 to 25). Cheaper default: ship empty with "Add your own" and fill it later; the maintainer picks which servers belong.
5. **Where Settings points.** Recommend a plain row in Settings for both "Connectors" and "Browser sign-ins". Cheaper default: Settings keeps only links, nothing else (already the plan).
6. **Old `/api/connectors` shape and job access.** Recommend leaving it exactly as is (jobs and approvals depend on it) and adding `listed` plus the health and permissions routes beside it. Cheaper default: same, no change; nothing to decide unless the maintainer wants Google accounts to become separate connector ids.

Decided without asking: browser sign-ins are not connectors and have their own page; OpenAPI connectors are cut; skills are deferred; the directory is bundled and offline.
