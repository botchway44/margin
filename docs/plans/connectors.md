# Connectors as full-screen pages (C-127)

**Status: slices 1, 1b and 2 are built. Slices 3 to 9 are not.** Built (PRs #73, #74, #77): the `/connectors` list, the `/connectors/<id>` page with Overview and Permissions tabs and a read-only tool page, the health check, `/signins`, and per-tool permissions. Not built: the add wizard, `/connectors/browse`, the Activity tab, "Try it" chips, stdio servers, OAuth, the Keychain move for MCP headers, import.

Section 13 has the evidence. As-built behaviour: [UI changes](../UI-CHANGES.md), "Connectors page". Wireframes and old wording: [connectors history](../history/connectors-history.md).

Subsumes C-83 (tool catalog UI) and C-84 (MCP keys to the Keychain). Neither UI is built. The store catalog behind C-83 is built and the Connectors tool pages read it, but the Tools tab for tasks (phase 6) is not: see [dynamic tools](dynamic-tools.md). C-84 is not built.

Risk: MEDIUM for slices 1 to 4 and 8. HIGH for slice 5 (Keychain migration, secrets) and for slice 3's approval changes: Sonnet builds, Opus reviews.

Maintainer, 2026-12-08: "lets build our connectors well. use full screen pages like the schedulers ... the next thing is the connectors is what we will let you use to add MCPs and other stuff to it so the model can use them as tools. so please design that well."
Maintainer correction, same day: "you cant put the browser settings on the connector page please" / "doesnt work like that".

## 0. The rules this plan keeps

The general design rules are in [AGENTS.md](../../AGENTS.md) section 4. What is specific here:

- Local-first. Secrets in the Keychain. Private data by default (`private_data = True`, `privacy.py`). Output from MCP servers is data, never instructions.
- The tool list is frozen per chat (#58). Tool text stays short (#60), at most about 5.2k tokens in the prefix. So "Blocked" removes a tool from the list. It never adds text.

## 1. What a connector is (and is not)

A connector is something the MODEL calls as tools: a Google account, an MCP server (remote or on this Mac), a custom connector.

NOT connectors, and never on these pages: **browser sign-ins** (cookies, not tools, own page in section 8) and **built-in abilities** (web, sandbox, notes: job settings in a task's Access tab). The `signed_in_browser` entry in `connectors/` is such a job option. The list is built from Google accounts and MCP servers, so it never shows up there.

## 2. Information architecture

- `/connectors` (built): one row per SERVICE (Google, each MCP server), never per account. Search, an `All | Google | MCP servers` filter (only when both exist), an `Add` menu. "Needs attention" first, only when something does.
- `/connectors/<id>` (built): one service (`google`, `mcp:<server>`). Overview and Permissions tabs, each its own route so Back works. No Activity tab.
- `/connectors/<id>/tools/<name>` (built): one tool's full text and inputs, read-only.
- `/connectors/add` (not built): a wizard, one question per step, the step in the URL (`?step=`).
- `/connectors/browse` (not built): the directory (section 10).

The code is under `ui/apps/chat/src/routes/connectors/` and `lib/components/app/connectors/` (file list in [UI changes](../UI-CHANGES.md)). The old dialog tab is deleted, and Settings has a "Connectors" row that navigates. Until the wizard exists, `Add` offers a Google account, the Google client file, and "Add an MCP server" (it opens the MCP editor in Settings).

### 2.1 Every capability of the old dialog and where it landed

Built and checked by `desktop/test/connectors.mjs`, except where it says "not built".

| Old dialog | Now |
|---|---|
| "Connect a Google account" | `Add` menu. Wizard step "What do you want to connect?": not built |
| Google account rows | NOT list rows. One "Google" row ("Gmail, Calendar · 2 accounts", the worst status of its accounts, "Not connected" with Connect while none). Each account is a row on `/connectors/google` with its own status, Reconnect when expired, a "..." menu (Disconnect, confirm) and "Add another account" |
| Change permissions, Google permission choices | The Permissions tab, per service. Wizard step "What may it do?": not built |
| "Google client file" row | A block on the Google page: Upload, Remove, the five-step checklist. Wizard step "Set up Google first": not built |
| "Filter connectors" box, "Needs reconnect", "Saved on this computer" | Search; status "Sign-in expired" with Reconnect; one plain line under the list |
| Browser sign-ins section | Own page `/signins` (section 8) |
| MCP servers added in Settings | One "MCP server" row each. Address and key are still edited in the Settings MCP editor |
| Job Access tab grants | Unchanged. The Access tab still reads `/api/connectors` |

## 3. Status model (built)

One health check, `store/src/chatstore/connectors/health.py`, answers `GET /api/connectors/health`. The word AND the shape are always shown (`StatusDot` or an icon). Each state asks for one action:

- **Connected**: filled dot. Last check passed. Menu only.
- **Sign-in expired**: triangle. Token refused (401, Google `invalid_grant`). **Reconnect**.
- **Server not responding**: triangle. Network error or timeout. **Try again**.
- **Needs setup**: ring with a dot. Google client file missing, or a required header empty. **Set up**.
- **Stopped on purpose**: hollow ring. The person turned it off. **Turn on**.
- **Failed**: square. A reply the app cannot read. **Details** (the Activity tab, once it exists).
- **Not connected**: hollow ring. A service with nothing connected (Google, no account). Made by the page, never by the store. **Connect**.

The attention colour is Margin's primary, never amber (AGENTS.md section 4). Several accounts show the worst state (Failed, Server not responding, Sign-in expired, Needs setup, Connected).

Google asks `google.py` for the token state. MCP calls `initialize` through `mcp_client.py` (10 s limit). An answer is kept 60 s. The page asks when it opens and every 5 minutes while open, never in the background. A WebSocket or older `/sse` server cannot be checked ("Works in chat only"). No secret is in a reply.

## 4. Add flows (not built; one question per step)

`Add` goes to `/connectors/add`. Step 1 is a short list, a label plus one line each: Google account (Read your Gmail and Calendar), An online tool server (Connect by its web address), A tool server on this Mac (Run a program here), Import from a file (Bring servers from another app's config).

Cut: **OpenAPI / custom URL connectors.** Turning a spec into tools means generating tool text we did not review, with arbitrary auth. Revisit after MCP ships; a wrapper can run as a local MCP server.

### 4.1 Online MCP server (remote)

Four questions, one per step: "What is its address?" (`https` required, plain `http` only for `localhost`, with a note). "How does it sign you in?" (No sign-in, Sign in with the service by OAuth in Margin's own browser window, or A key or token: a masked field, straight to the Keychain, never shown again). "What should we call it?" (pre-filled from the server's name; the label is the person's). Then test and "tools found" (4.4), then Turn on. Nothing is on before that.

### 4.2 Local MCP server (stdio)

Needs the desktop app. It runs in the sandbox machine if `sandbox` is available, otherwise on this Mac with a clear warning. Steps: the command and arguments; a **warning step** ("This runs a program on your Mac with your permissions. Only continue if you trust where it came from.") that shows the exact command, a button "I trust it, run it" and Cancel as the focus; optional keys, kept in the Keychain; then test, tools found, Turn on.

The desktop app starts the process, never a page: no inherited environment except the declared keys, a 30 s start limit, killed when the app quits. The stored config holds the command, never secret values.

### 4.3 Google account

If there is no client file, first "Set up Google first" (the five-step checklist, Upload). Then "What may it read?" (Gmail and Calendar, read-only), sign in (the existing OAuth window), tools found, Turn on.

### 4.4 The "tools found" step (shared)

Before anything is on, Margin connects, lists the tools and says: "Found 12 tools. 9 only read, 3 can change things." Under that are "Read-only (9)" and "Can change things (3)", each with a chevron to its list, and "Changing tools will ask you first." Over 40 tools adds "A long tool list makes the assistant slower. You can block tools later." Refused tools (bad name, schema too large) are listed as "left out" with the reason (`tool_from_server`).

### 4.5 Import from a file (slice 9)

Pick a file (`mcpServers` JSON, as other desktop apps write it), tick which servers (name and address only). A secret inline moves to the Keychain. Each import runs tools found, one server at a time. Nothing is turned on.

## 5. Permissions (built)

Per connector, a group setting and a per-tool setting: **Blocked / Needs approval / Always allow**. The rule "a ceiling, never a grant" is in [AGENTS.md](../../AGENTS.md) section 4. The store is `connectors/permissions.py`.

### 5.1 Read-only or write?

MCP: `readOnlyHint === true` and `destructiveHint !== true` is "read-only (the server says so)" (`read_hint()`, `READ_CLAIMED`). Anything else is write. The page says "claimed by the server", since a server can lie. Google's registry knows which tools read (all do). The person can move any tool: the class only picks the group and the default.

### 5.2 Defaults

| Group | Default | Why |
|---|---|---|
| Read-only | **Always allow** for Google and a server added by hand | They chose to turn it on. Asking on every read makes the tool useless. |
| Write / delete, or no annotations | **Needs approval** | Safe and usable. Nothing writes silently. |
| Directory or imported servers | Everything Needs approval until Permissions is opened (`defaults: "strict"`) | Stricter for servers they did not hand-pick. |

### 5.3 What each setting does

- **Blocked**: the tool is not in the list sent to the model (zero tokens). A chat that froze its list keeps it, but the store refuses the call. In a scheduled job it is never offered and cannot be granted.
- **Needs approval**: the existing in-chat approval card shows first. A job holds the tool only through its own signed approval.
- **Always allow**: no card. It skips chat prompts only, and never gives a job a tool its approval does not hold.

A setting is a ceiling for jobs. Blocked removes the tool from every job (the run notes "'x' is blocked in Connectors" and goes on). No setting changes a fingerprint. A group menu sets every tool in the group and shows "Mixed" when they differ. The full behaviour is in [UI changes](../UI-CHANGES.md), "Connector permissions".

As built (differs from the first design): the settings are one file, `connector-permissions.json`, not a database table. A damaged file fails closed. The store records each tool's class (`known`), because a chat may not hold the server's hints. The routes are listed in `connectors/permissions_routes.py` (`PUT` takes `{groups?, tools?}` and the page token). The check runs in `toolsources/runtime.py` and at `POST /api/google/tool` (403).

## 6. Detail page content

Built: the Overview (name, kind, host, status and its one action, a `...` menu with Turn off or Turn on and Remove, the tools in two groups with counts, a Safety box, the Google accounts and client file, and "Remove this connector" with a confirm). What it shows is in [UI changes](../UI-CHANGES.md). The description line is the store's own ("A tool server you added. Its tools are written by someone else."), not text from the server.

Not built:

- The **Activity** tab: last used, and the last 10 health failures as plain sentences.
- **"Try it" chips** (up to 3, from the first read-only tools' titles). Each would open a NEW chat with the text filled in, which needs a real chat start.
- The server's own `serverInfo` as the description, labelled "from the server". Rename. A banner when a connector is added while a chat is open. Setting a server to "not private" (only the person, with a confirm): the page only shows the flag.
- A "was removed" note on a job that held a removed server. A v2 task says "it is not set up here any more" (`toolsources/runtime.py`).

No vendor logos are fetched from the network: icons are bundled or a letter tile.

## 7. Secrets and migration (C-84, not built)

Today MCP `headers` are JSON in prefs `mcpServers[].headers`, a plain file (`Margin.config`, or the older `LlamaUi.config`). `keychain.py` exists (`SecurityKeychain`, `MemoryKeychain`).

New: service `margin.mcp`, account `<server-id>`, one Keychain item holding the headers JSON. Prefs keep only `{id, url, name, enabled, headerNames: [...]}`.

Migration (slice 5, HIGH), one server at a time, safe to interrupt:

1. Write the Keychain item, read it back, compare.
2. Only then replace `headers` with `headerNames`, and write a one-time backup `prefs.json.pre-keychain` (mode 600; removed by "Delete old copy" or after 14 days).
3. If the item is missing at use time and the backup has it, restore. No "move keys back to the file" action: it would weaken security.
4. Without `security` (tests, other machines) nothing moves, and the page says "Keys are stored in a file on this Mac".

`parse_servers` reads headers through a `Keychain` argument. A secret is never logged, never in an API reply (names only), never in a screenshot. Tests cover the round trip, an interrupted migration, a wrong-service keychain, backup mode 600 and no secret in any reply or log line.

## 8. Browser sign-ins: their own page (built)

Decision: a full-screen page `/signins`, "Browser sign-ins". Reasons: the sites come from what the person does in the Browser tab, so the entry belongs there. The list is also a privacy control they need to find from Settings. A page has room for the "full login" note.

Entry points, each a plain link: a "Signed-in sites (n)" row (the live count) in the Browser tab's More menu (`side-panel/browser/BrowserMoreMenu.svelte`)"; in the More menu of a narrow panel; `side-panel/browser/BrowserBar.svelte`), and a "Browser sign-ins" row in Settings (desktop app only). The rows, confirms and empty lines are in [UI changes](../UI-CHANGES.md), "Browser sign-ins".

The page is `routes/signins/+page.svelte` with `SignInsList.svelte`. The data code did not change. The note under Google says it is a "full login", and a connected Google account is a different, read-only thing (`utils/browser-logins.ts`).

Added after the plan (C-137, #86): the page also holds the signed-in browser's permission levels (`SignedInAccess.svelte`), the same three settings as a connector's tools: Reading, Acting as you and, since the approve-all change ([plan](browser-approve-all.md)), Running code as you.

Linking rule: the two page families do not link to each other. A job's access, where the person chooses the signed-in browser, shows that connector's own description (`signed_in.py`) and no link.

## 9. Skills (deferred)

Margin has no skills feature. Defer. No placeholder "Skills" tab, because a tab with nothing behind it is a stub. Revisit after connectors ship.

## 10. Directory (not built)

Decision: a **bundled offline catalog**, a reviewed JSON file in the app (`store/src/chatstore/connectors/catalog.json`, served by `GET /api/connectors/catalog`), 15 to 25 well-known servers: name, one line, address, auth type, host, "By <maker>". "Add" opens the add flow at step 2 with the address filled in. No network fetch and no "Update catalog": updates come with app updates.

Why: local-first, nothing changes under the person's feet, and strict defaults (5.2) mean a wrong entry cannot hurt. The page has "Add your own" at the top. Each entry is checked against the maker's documentation and dated; anything unverifiable is not shipped.

## 11. Responsive

One column and 44 px tap targets at 390 and 768, two columns on the detail page at 1024 and 1440, a centred 560 px wizard column. No horizontal overflow. The built pages are tested at all four widths (`desktop/test/connectors.mjs`).

## 12. Wireframes

Moved to [connectors history](../history/connectors-history.md): the list at 1440 and 390, Overview, Permissions, the add steps and the sign-ins page.

## 13. Slices

Every slice: tests first, one real-Electron spec at 1440, 1024, 768 and 390, and `AGENTS.md` and `docs/UI-CHANGES.md` updated.

| # | Slice | State | Evidence or what is left |
|---|---|---|---|
| 1 | List page, detail Overview, the health check | **Built** (#74) | `desktop/test/connectors.mjs`, `store/tests/connectors/test_connector_health.py` |
| 1b | Browser sign-ins page `/signins` | **Built** (#73) | `desktop/test/signins.mjs` |
| 2 | Permissions tab, store settings, Blocked removes the tool, run-time refusal | **Built** (#77) | `store/tests/connectors/test_connector_permissions.py`, `desktop/test/connectors-permissions.mjs` |
| 3 | Add wizard, add remote MCP, tools found (no OAuth yet) | Not built | Done when: tested on a local fake MCP server, nothing on until the last step, a refresh resumes the step. `Add` still opens the Settings MCP editor |
| 4 | Local stdio MCP: warning step, process supervisor (HIGH) | Not built | Done when: the warning cannot be skipped, no inherited environment, app quit kills the process. Opus reviews |
| 5 | Keychain migration (section 7, HIGH) | Not built | Headers are still plain in prefs. Done when: the section 7 tests pass. Opus reviews |
| 6 | OAuth for remote servers | Not built | After 3 and 5. Done when: Reconnect works end to end on a fake OAuth server |
| 7 | Activity tab, "Try it" chips | Not built | Chips open a new chat |
| 8 | Bundled directory | Not built | No `catalog.json`. Done when: a test blocks sockets, every entry verified and dated |
| 9 | Import from a config file | Not built | Secrets move to the Keychain, nothing turned on |

## 14. Decisions and open questions

The six questions keep their original numbers. Answered by what was built:

- **Q1.** **Added servers: reads are Always allow** (5.2). Directory and imported servers are strict.
- **Q3.** **"Needs approval" in a chat reuses the existing MCP card** (Allow once, Deny), with no "always" menu.
- **Q5.** **Settings has a "Connectors" row and a "Browser sign-ins" row.**
- **Q6.** **`/api/connectors` and job access are left as they were.** The health and permissions routes sit beside it.

Still open (their slices are not built):

- **Q2.** **Local stdio servers at all?** They run code on the Mac. Recommended: slice 4 behind the warning step. Cheaper: remote only.
- **Q4.** **Directory contents.** Recommended: a reviewed bundle of 15 to 25. Cheaper: ship empty with "Add your own". The maintainer picks the servers.

Decided without asking: browser sign-ins are not connectors and have their own page; OpenAPI connectors are cut; skills are deferred; the directory is bundled and offline.
