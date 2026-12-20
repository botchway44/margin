# Connectors as full-screen pages (C-127)

**Status: slices 1, 1b and 2 are built. Slices 3 to 9 are not.** Built (PRs #73, #74, #77): `/connectors` list, `/connectors/<id>` with Overview and Permissions tabs and a read-only tool page, the health check, `/signins`, per-tool permissions. Not built: add wizard, `/connectors/browse`, Activity tab, "Try it" chips, stdio servers, OAuth, Keychain move for MCP headers, import.

As-built behaviour: [UI changes](../UI-CHANGES.md), "Connectors page". Wireframes and old wording: [connectors history](../history/connectors-history.md).

Subsumes C-83 (tool catalog UI) and C-84 (MCP keys to the Keychain). Neither UI is built; the store catalog behind C-83 is built (see [dynamic tools](dynamic-tools.md)).

Risk: MEDIUM for slices 1 to 4 and 8. HIGH for slice 5 (Keychain, secrets) and slice 3's approval changes: Sonnet builds, Opus reviews.

Maintainer, 2026-12-08: "lets build our connectors well. use full screen pages like the schedulers ... the next thing is the connectors is what we will let you use to add MCPs and other stuff to it so the model can use them as tools. so please design that well." Correction, same day: "you cant put the browser settings on the connector page please".

## 0. The rules this plan keeps

General rules: [AGENTS.md](../../AGENTS.md) section 4. Here: local-first, secrets in the Keychain, private data by default, MCP output is data never instructions. The tool list is frozen per chat (#58) and tool text stays short (#60, about 5.2k tokens in the prefix), so "Blocked" removes a tool and never adds text.

## 1. What a connector is (and is not)

Something the MODEL calls as tools: a Google account, an MCP server (remote or local), a custom connector. NOT connectors: **browser sign-ins** (cookies, own page, section 8) and **built-in abilities** (web, sandbox, notes: a task's Access tab). `signed_in_browser` is such a job option and never shows in the list.

## 2. Information architecture

- `/connectors` (built): one row per SERVICE (Google, each MCP server), never per account. Search, `All | Google | MCP servers` filter, `Add` menu, "Needs attention" first.
- `/connectors/<id>` (built): `google` or `mcp:<server>`. Overview and Permissions tabs, each its own route. No Activity tab.
- `/connectors/<id>/tools/<name>` (built): read-only tool text and inputs.
- `/connectors/add` (not built): wizard, one question per step, step in the URL (`?step=`).
- `/connectors/browse` (not built): the directory (10).

Until the wizard exists, `Add` offers a Google account, the Google client file, and "Add an MCP server" (opens the Settings MCP editor).

### 2.1 Every capability of the old dialog and where it landed

Checked by `desktop/test/connectors.mjs`.

| Old dialog | Now |
|---|---|
| Connect a Google account | `Add` menu (wizard step not built) |
| Google account rows | One "Google" row ("Gmail, Calendar · 2 accounts", worst status). Each account is a row on `/connectors/google` with Reconnect, a "..." menu (Disconnect, confirm) and "Add another account" |
| Permissions | The Permissions tab, per service |
| Google client file | A block on the Google page: Upload, Remove, five-step checklist |
| Filter, "Needs reconnect", "Saved on this computer" | Search; "Sign-in expired" with Reconnect; one plain line |
| Browser sign-ins | Own page `/signins` (8) |
| MCP servers from Settings | One row each; address and key still edited in the Settings MCP editor |
| Job Access grants | Unchanged (still reads `/api/connectors`) |

## 3. Status model (built)

One health check, `connectors/health.py`, answers `GET /api/connectors/health`. The word AND a shape are always shown. Each state asks for one action:

- **Connected**: filled dot. **Sign-in expired**: triangle (401, `invalid_grant`), **Reconnect**. **Server not responding**: triangle (network error, timeout), **Try again**. **Needs setup**: ring with dot (client file missing, required header empty), **Set up**. **Stopped on purpose**: hollow ring, **Turn on**. **Failed**: square (unreadable reply), **Details**. **Not connected**: hollow ring, made by the page, **Connect**.

Attention colour is Margin's primary, never amber. Several accounts show the worst state (Failed, Server not responding, Sign-in expired, Needs setup, Connected). Google asks `google.py`; MCP calls `initialize` via `mcp_client.py` (10 s limit). Answers kept 60 s; the page asks on open and every 5 minutes while open. WebSocket or old `/sse` servers cannot be checked ("Works in chat only"). No secret in a reply.

## 4. Add flows (not built; one question per step)

Step 1, a label plus one line each: Google account, An online tool server, A tool server on this Mac, Import from a file.

Cut: **OpenAPI / custom URL connectors**: turning a spec into tools means generating unreviewed tool text with arbitrary auth. Revisit after MCP; a wrapper can run as a local MCP server.

### 4.1 Online MCP server (remote)

One question per step: address (`https` required, plain `http` only for `localhost`); sign-in (none, OAuth in Margin's own window, or a key or token: masked, straight to the Keychain, never shown again); name; then test and "tools found" (4.4); then Turn on. Nothing is on before that.

### 4.2 Local MCP server (stdio)

Desktop app only. Runs in the sandbox machine if available, otherwise on this Mac with a clear warning. Steps: command and arguments; a **warning step** that shows the exact command, "I trust it, run it", Cancel focused; optional keys in the Keychain; test; Turn on. The desktop app starts the process, never a page: no inherited environment except declared keys, 30 s start limit, killed on quit. Stored config holds the command, never secrets.

### 4.3 Google account

If no client file: "Set up Google first" (checklist, Upload). Then "What may it read?" (read-only), sign in, tools found, Turn on.

### 4.4 The "tools found" step (shared)

Connect, list, say "Found 12 tools. 9 only read, 3 can change things." with two collapsed lists and "Changing tools will ask you first." Over 40 tools adds a slowness note. Refused tools (bad name, schema too large) are listed as "left out" with the reason.

### 4.5 Import from a file (slice 9)

Pick a file (`mcpServers` JSON), tick servers. Inline secrets move to the Keychain. Tools found runs per server. Nothing is turned on.

## 5. Permissions (built)

Per connector, a group setting and a per-tool setting: **Blocked / Needs approval / Always allow**, a ceiling never a grant ([AGENTS.md](../../AGENTS.md) section 4). Store: `connectors/permissions.py`.

### 5.1 Read-only or write?

MCP: `readOnlyHint === true` and `destructiveHint !== true` is read-only ("claimed by the server", since servers can lie); anything else is write. Google's tools all read. The person can move any tool: the class only picks the group and the default.

### 5.2 Defaults

| Group | Default | Why |
|---|---|---|
| Read-only | **Always allow** for Google and hand-added servers | They chose to turn it on; asking on every read makes it useless. |
| Write / delete / no annotations | **Needs approval** | Nothing writes silently. |
| Directory or imported servers | All Needs approval until Permissions is opened (`defaults: "strict"`) | Not hand-picked. |

### 5.3 What each setting does

- **Blocked**: not in the list sent to the model (zero tokens). A chat with a frozen list keeps it but the store refuses the call. A job never gets it.
- **Needs approval**: the existing in-chat card first; a job holds the tool only through its own signed approval.
- **Always allow**: no card; skips chat prompts only, never grants a job a tool its approval lacks.

Blocked removes the tool from every job (the run notes "'x' is blocked in Connectors" and goes on). No setting changes a fingerprint. A group menu sets every tool and shows "Mixed" when they differ. Details: [UI changes](../UI-CHANGES.md), "Connector permissions".

As built: settings are one file `connector-permissions.json`, not a table; a damaged file fails closed; the store records each tool's class (`known`) because a chat may not hold the server's hints; `PUT` takes `{groups?, tools?}` and the page token; the check runs in `toolsources/runtime.py` and `POST /api/google/tool` (403).

## 6. Detail page content

Built: Overview (name, kind, host, status and its action, a `...` menu with Turn off/on and Remove, tools in two groups, a Safety box, Google accounts and client file, "Remove this connector" with confirm). The description line is the store's own, not server text.

Not built: the **Activity** tab (last used, last 10 health failures); **"Try it" chips** (open a NEW chat with text filled); the server's `serverInfo` as description; Rename; a banner when added while a chat is open; setting a server "not private"; a "was removed" note on a job. No vendor logos fetched from the network.

## 7. Secrets and migration (C-84, not built)

Today MCP `headers` are plain JSON in prefs (`mcpServers[].headers`). `keychain.py` exists. New: service `margin.mcp`, account `<server-id>`, one Keychain item holding the headers JSON; prefs keep only `{id, url, name, enabled, headerNames}`.

Migration (slice 5, HIGH), one server at a time, safe to interrupt:

1. Write the Keychain item, read it back, compare.
2. Only then replace `headers` with `headerNames` and write a one-time backup `prefs.json.pre-keychain` (mode 600; removed by "Delete old copy" or after 14 days).
3. If the item is missing at use time and the backup has it, restore. No "move keys back to the file" action.
4. Without `security` nothing moves and the page says "Keys are stored in a file on this Mac".

`parse_servers` reads headers through a `Keychain` argument. A secret is never logged, in an API reply, or a screenshot. Tests: round trip, interrupted migration, wrong-service keychain, backup mode 600, no secret in any reply or log.

## 8. Browser sign-ins: their own page (built)

Decision: full-screen `/signins`, "Browser sign-ins". The sites come from the Browser tab, the list is a privacy control, and a page has room for the "full login" note. Entry points: a "Signed-in sites (n)" row in the Browser tab's More menu (also on a narrow panel) and a "Browser sign-ins" row in Settings (desktop only). Page: `routes/signins/+page.svelte` with `SignInsList.svelte`; data code unchanged. A connected Google account is a different, read-only thing.

Added later (C-137, #86): the page also holds the signed-in browser's permission levels (`SignedInAccess.svelte`): Reading, Acting as you and, since [approve-all](browser-approve-all.md), Running code as you.

Linking rule: the two page families do not link to each other.

## 9. Skills (deferred)

No skills feature. No placeholder tab (a stub). Revisit after connectors ship.

## 10. Directory (not built)

Decision: a **bundled offline catalog** (`connectors/catalog.json`, `GET /api/connectors/catalog`), 15 to 25 servers: name, one line, address, auth type, host, maker. "Add" opens the flow at step 2 with the address filled. No network fetch or "Update catalog". Why: local-first, nothing changes under the person, strict defaults (5.2) limit a wrong entry. "Add your own" at the top. Each entry checked against the maker's docs and dated; unverifiable ones are not shipped.

## 11. Responsive

One column and 44 px tap targets at 390 and 768, two columns on detail at 1024 and 1440, a centred 560 px wizard column, no horizontal overflow. Tested at four widths.

## 12. Wireframes

Moved to [connectors history](../history/connectors-history.md).

## 13. Slices

Every slice: tests first, one Electron spec at four widths, `AGENTS.md` and `UI-CHANGES.md` updated.

| # | Slice | State | Done when |
|---|---|---|---|
| 1 | List, detail Overview, health check | **Built** (#74) | |
| 1b | `/signins` | **Built** (#73) | |
| 2 | Permissions tab, store, Blocked removes tool, run-time refusal | **Built** (#77) | |
| 3 | Add wizard, remote MCP, tools found (no OAuth) | Not built | tested on a fake MCP server, nothing on until the last step, refresh resumes |
| 4 | Local stdio MCP, warning, supervisor (HIGH) | Not built | warning unskippable, no inherited env, quit kills process; Opus reviews |
| 5 | Keychain migration (7, HIGH) | Not built | section 7 tests pass; Opus reviews |
| 6 | OAuth for remote servers | Not built | after 3 and 5; Reconnect works on a fake OAuth server |
| 7 | Activity tab, "Try it" chips | Not built | |
| 8 | Bundled directory | Not built | test blocks sockets; entries verified and dated |
| 9 | Import from a config file | Not built | secrets to Keychain, nothing on |

## 14. Decisions and open questions

Answered by what was built: **Q1** added servers' reads are Always allow, directory and imported are strict. **Q3** "Needs approval" reuses the existing MCP card (Allow once, Deny), no "always" menu. **Q5** Settings has a "Connectors" row and a "Browser sign-ins" row. **Q6** `/api/connectors` and job access are unchanged.

Still open: **Q2** local stdio servers at all? Recommended: slice 4 behind the warning; cheaper: remote only. **Q4** directory contents: recommended a reviewed 15 to 25; cheaper: ship empty with "Add your own". The maintainer picks the servers.

Decided without asking: browser sign-ins are not connectors; OpenAPI connectors cut; skills deferred; directory bundled and offline.
