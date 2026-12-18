# Every tool the CLI can reuse: where it runs and how (C-436)

Status: plan, nothing built. Board line C-436. Follows `docs/plans/agent-core-cli.md` (section 4, "The CLI").

Owner, 2026-12-17: "make sure all tools are available since we are not reimplementing ... we are not implementing anything, just reusing the features so let's make sure these backbone for reusability are set, because we don't need to rebuild them, so fix all." The CLI must reach EVERY tool the app offers by calling the SAME executor the app calls. Which tools are on is a policy (an explicit allowlist; the benchmark default is the memory tools), not a limit in the code.

**Evidence rule.** App and store `file:line` are `origin/main` at 185ea056. The CLI is the as-built `feature/agent-core-s4-cli` at 7d87739e (another builder is still working there, so its line numbers can move). **[read]** = read in the code, not run. **[not verified]** = could not check, with the reason. Nothing here was run: the machine is busy, and no store, model or app was started.

**Short names used in the tables.**
- `A` = `ui/apps/chat/src/lib/stores/agentic/index.svelte.ts`. `T` = `ui/apps/chat/src/lib/stores/tools.svelte.ts`. `S/` = `ui/apps/chat/src/lib/services/`. `U/` = `ui/apps/chat/src/lib/utils/`. `st/` = `store/src/chatstore/`. `cli/` = `ui/apps/margin-cli/src/` (at 7d87739e).
- `{llama}` = the llama-server base URL. `{store}` = the chat store base URL. `TOKEN` = the header `x-margin-ui: <page token>`.

## 0. Headline

1. **Most tools are plain HTTP today.** The 51 default tools split like this:
   - 7 run on llama-server (`POST /tools`) or the store's shell fence.
   - 11 are page code that makes one store HTTP call: notebook x4, output_read, web x2, tasks x4. (search_chats works the same way but is not in the 51.)
   - 6 are schedule calls to the store.
   - 3 call the store's Docker sandbox.
   - 18 of the 20 browser tools can run in the store's hidden browser (Docker).
   - `get_datetime` is pure code, and `read_media` is a llama-server read.
   - That leaves **4 of the 51** that need the page or the desktop app: `run_javascript` (an iframe and Worker in the page), `board_show` (the side panel), and `browser_show` and `browser_upload` (the visible app browser only).
   
   `get_info` has a small page fallback (it reads `navigator`) when llama-server does not serve it; the core version can replace it. Beyond the 51, these need the desktop app: computer control, visible-browser tabs (`app-N`), approving a scheduled job, and approving a Google `sheets_update`. MCP needs an MCP client, and that runs in Node too.
2. **No app executor can be imported from Node today, and none of them needs to stay that way.** Every `S/*.service.ts` executor imports `S/remote-db.ts` (it reads `import.meta.env.VITE_STORE_URL`) and most import `S/store-error.ts` (it pulls in the `svelte-sonner` toast, which needs runes). Both fail in plain Node (parent plan, section 1b, probed). The logic that matters is already split: each family has a pure `U/<family>-tool.ts` with `to<X>Request` (method, path, body) and `format<X>Reply`, and those import only the enums and types barrels. The CLI already uses four of them, moved into `@margin/agent-core` (notebook, output, search-chats, get-datetime: `ui/lib/agent-core/src/` at 7d87739e).
3. **The as-built CLI copies the transport half.** `cli/tools/files.ts` repeats `S/tools.service.ts:25-48`, `cli/tools/output.ts` repeats `S/output.service.ts:22-24`, and `cli/tools/private-paths.ts:1-4` says it is "A NARROWED COPY" of `U/folder-scope.ts`. Adding 40 more tools the same way gives 40 more copies, which the owner ruled out.

**Recommended:** move the executors themselves (transport included) into `@margin/agent-core` as `ToolExecutor`s behind one injected `ToolTransport` port (store URL, fetch, page token, llama URL, log sink). Each UI service becomes a one-line adapter over the core executor and keeps its signature, so its unit tests keep guarding it. The CLI plugs in the same executors. Page-only and desktop-only work goes behind two optional ports, `PagePort` and `DesktopPort`. The UI fills them from the DOM and `window.desktop`. The CLI leaves them empty, so the executor itself returns the refusal and names the reason. Section 3 gives the order (W0 to W13) with a test for each step.

## 1. The gate every call passes in the app

`executeTool` (`A:1070-1482`) runs these steps in this order. The table in section 2 refers to them by letter.

| Step | What | Where | Applies to |
|---|---|---|---|
| P | Private-path block: the store's other chats and its database are never reachable | `A:1082-1084`, `A:589-608` (`U/folder-scope.ts` `blockedPrivatePaths`, scope from `GET /api/memory?conv=`) | llama-server tools only (`A:590`) |
| L | Loop guard: the same call with the same answer again and again is refused | `A:1087-1111` (`U/loop-guard.ts`) | every tool |
| F | Folder guard: the store judges where the path really leads. It answers `allow`, `ask` or `blocked` | `A:1114-1134`, `A:1545-1600` → `POST {store}/api/folderguard/check {convId, tool, args, folder, toolCallId}` (`st/server.py:711-712,1560-1610`; `st/folderguard.py:165-229`) | llama-server tools and `read_media` (`A:1548-1549`) |
| B | Memory budget: a limit on note reads per question | `A:1137-1147` (`U/memory-budget.ts`) | notebook and note reads |
| C | Connector level: Blocked, Needs approval or Always allow, read fresh from the store | `A:1151,1187-1198`; target `T:544-556` (board, `mcp-<id>`, google) | MCP, Google, board |
| SI | Signed-in browser levels (Reading, Acting, Running code, Upload) and the first-use card "Use your signed-in browser?" | `A:1154-1186`; `S/browser-choice-gate.ts:15-30`; `docs/SECURITY.md:104` | `browser_*` on `app-N` tabs, and `browser_open where="app"` |
| BG | Board gate: an edit of the person's own shapes asks at `board_remove`'s level | `A:1200-1209`; `S/board-gate.ts:1-10` | `board_*` |
| AP | Approval plan from the "Approve tool calls" setting: `ask`, `folder` (the default) or `all` | `A:1229-1248`; `U/tool-approval.ts:4-6,13,30-42` | every tool except MCP (`A:1230`) |
| K | The card, unless the tool is in the always-allowed list (`Margin.alwaysAllowedTools`, kept in the store's prefs through `S/app-storage.ts:1-14`) | `A:1267-1404`; `stores/agentic/gates.svelte.ts:145-153` | when AP = `normal` or `outside-card` |

**What that means at the default level (`folder`)** [read]: a call that does not leave the opened folder gets AP = `auto` and **runs with no card** (`U/tool-approval.ts:39-41`). That covers every page tool (web, tasks, schedule, sandbox, hidden browser), because the folder guard only judges llama-server tools and `read_media`. Cards appear only in these cases: a file call outside the folder (`outside-card`); a connector or board tool set to Needs approval; a signed-in browser call; a shell that is not fenced (`A:1231-1235`: it asks every time, at every level); and the `ask` level.

**Headless rule (applies in every row):** P, L, F and B run exactly as in the app, through the core functions (the CLI already does this: `cli/tools/index.ts:106-153`). A call the app would run with **no card** runs. A call that would show **any card** is refused with the CLI's existing refusal text (`cli/tools/refusal.ts:13-15`), unless a flag approves that group (question 3). A call outside the folder is always refused: a headless run never grants a folder. Connector levels come from the throwaway store's own `GET /api/connectors/permissions` (`st/connectors/permissions_routes.py:3`), never from the owner's store.

## 2. The 51 default tools, then everything else the app can offer

Columns: **Runs where** (with the dispatch line). **Headless call**: method, path, headers and body, then the reply. **Wrapper**: the UI function that wraps it, and whether Node can import it unchanged. **App gate**: steps from section 1. **Headless**: what the CLI does. **Feasible**: `yes` (plain HTTP), `setup` (needs Docker, a model, the macOS fence or an account) or `desktop` (needs the Electron window or IPC). **Risk** in a benchmark. **Group / default**.

Common to the llama-server rows: the call is `POST {llama}/tools` with headers `content-type: application/json`, `x-tool-cwd: <folder>` and `X-Conversation-Id: <conv>` (`S/tools.service.ts:115-123`), and body `{tool, params}`. The reply is `{plain_text_response}` or `{error}`, or any other JSON, which is passed on as text (`S/tools.service.ts:39-47`). The app sends it through `apiFetch` (`U/api-fetch.ts:65-90`), which adds the default JSON and auth headers and throws on a non-2xx status. After a read, the app wraps a downloaded file as data (`A:738`, `U/download-fence.ts:121`). Wrapper: `ToolsService.executeTool`. **Node import: no**, because it imports the `#lib/constants` and `#lib/utils` barrels, which end at `$app` (parent plan 1b).

| # | Tool | Runs where (dispatch) | Headless call → reply | Wrapper, Node import? | App gate | Headless | Feasible | Risk | Group / default |
|---|---|---|---|---|---|---|---|---|---|
| 1 | read_file | llama-server, `A:732-741` | common llama-server call | ToolsService, no | P L F B AP | runs inside the folder; outside it is refused | yes. **Wired** (`cli/tools/files.ts:33-69`) | reads files in the folder (contamination if the folder holds answers) | memory / on |
| 2 | grep_search | same | same | same | P L F B AP; F also scans links inside walked folders (`st/folderguard.py:210-221`) | same | yes, wired | same | memory / on |
| 3 | file_glob_search | same | same | same | same | same | yes, wired | same | memory / on |
| 4 | write_file | same | same. On `allow`, the store keeps the old version first, and refuses the write if it cannot (`st/server.py:1606-1610`) | same | P L F AP; at `folder` level a write inside the folder needs no card | runs only inside the folder; no store answer means no write (`cli/tools/index.ts:131-150`) | yes, wired (`--tools files-write`) | writes; can write memory (section 5) | files-write / off |
| 5 | edit_file | same | same | same | same | same | yes, wired | same | files-write / off |
| 6 | get_info | llama-server when it serves it; otherwise the page (`A:748`, `U/browser-info.ts:31-39`) | server: common call. Page fallback: `{note, os}` from `navigator` | server: ToolsService, no. Page: `browser-info.ts` imports `$app/env`, no | AP | server: run it. Fallback: the core version with the OS passed in | yes | tells the model the OS (low) | info / off |
| 7 | exec_shell_command | **The store's fence**, not llama-server, when the fenced shell is offered (`A:695-730`). llama-server runs it only when it serves the shell itself (`U/shell-tool.ts:40-77`) | `POST {store}/api/shell/run` (or `/stream`, NDJSON). Headers `content-type`, TOKEN, `x-conversation-id`. Body `{command, timeout (seconds), background?, once: [folders]}`. Reply `{exit_code, output, timed_out, fence_refused, seconds}`, or `{job}` when it runs in the background. 503 = no fence (`S/shell.service.ts:175-232`; `st/server.py:43,889-920`) | `ShellService.executeShell`, no (`remote-db`) | L, then F scans the command for obvious paths only (`st/folderguard.py:17-20`), AP; a shell that is not fenced always asks (`A:1231-1235`) | only when F says `allow`; `once` is always `[]`; refused if not fenced or if llama-server serves the shell. **The shell's "opened folder" is the store's single global workspace (`st/server.py:901`, `workspace.current()`), not the chat's folder.** The CLI must `POST {store}/api/workspace {path}` with TOKEN on the throwaway store first (`st/server.py:50`), one run per store at a time | setup (the macOS fence; no desktop app needed) | **high**: runs code on the Mac; **reads are not fenced** (`st/folderguard.py:20`), so it can read any file the user can, including benchmark answers | shell / off |
| 8 | get_datetime | page, pure (`A:746`) | none (the clock) | moved to core: `ui/lib/agent-core/src/get-datetime.ts` | AP | runs; `--date` fixes the clock | yes, wired | the real date leaks into a dated benchmark without `--date` | memory / on |
| 9 | notebook_index | page → store (`A:790-792`) | `GET {store}/api/notebook?<query>` through the read channel (`S/notebook.service.ts:32`; query built by `U/notebook-tool.ts:40`) → `formatNotebookReply` | `executeNotebookTool`, no (probed `$state`) | L B AP | runs | yes, wired (`cli/tools/notebook.ts`) | reads this chat's notebook | memory / on |
| 10 | notebook_search | same | same | same | same | same | yes, wired | same | memory / on |
| 11 | notebook_read | same | same | same | same | same | yes, wired | same | memory / on |
| 12 | notebook_resume | same | same (a GET: it reads, writes nothing) | same | same | same | yes, wired | same | memory / on |
| 13 | output_read | page → store (`A:778-780`) | `POST {store}/api/outputs/read` with TOKEN (`S/output.service.ts:22-24`; the store checks the token, `st/server.py:1076-1078`) | `executeOutputTool`, no | L AP | runs | yes, wired (`cli/tools/output.ts`) | reads saved long results (may be private mail text in a real store) | memory / on |
| 14 | read_media | page → llama-server `read_file` with `x-resp-type: base64` (`A:754-764`; `S/read-media.service.ts:53-96`; `S/tools.service.ts:59-75`), then the result becomes image or audio parts (`A:1455-1481`) | common call plus `x-resp-type: base64`. Note: `executeToolRaw` sends `x-tool-cwd` but no `X-Conversation-Id` (`S/tools.service.ts:65-69`) | `ReadMediaService`, no | F judges it (`A:1548-1549`); **P does not** (`A:590` is llama-server tools only) [read]; AP | runs; needs core `media-content-parts` | setup (a vision or audio model; offered only then, `T:759-767`) | reads files | memory / off (text benchmark) |
| 15 | run_javascript | **page**: a sandboxed iframe plus a Worker, with an optional nerdamer prelude from Vite's `virtual:nerdamer` (`A:817`; `S/sandbox.service.ts:25-45,80-110`; `S/sandbox-harness.ts:20-36`) | none: there is no HTTP route | `SandboxService`, no (DOM, Vite import) | L AP | refused: "needs the page". Later option: the same harness in headless Chromium (W13) | desktop-free but **needs a browser page** | low (no network by CSP); compute only | sandbox / off |
| 16 | sandbox_run | page → store → Docker (`A:813-815`) | `POST {store}/api/sandbox/run`, `content-type` only, no token, no conversation. Body `{command, background, timeout}`. Reply `{exitCode, output, seconds, timedOut, job}` (`S/sandbox-machine.service.ts:17-27,35-46`; `st/server.py:715-716,935`) | `executeSandboxMachineTool`, no | L AP (no card at `folder`) | runs when the group is on | setup (Docker or OrbStack; `st/sandbox.py:1-12`) | **internet** through the egress proxy (open mode is the default), so answers can be looked up; **one machine shared by every chat** (no conversation is sent), so state carries over between questions | sandbox / off |
| 17 | sandbox_check | same | `POST {store}/api/sandbox/check` | same | same | same | setup | low | sandbox / off |
| 18 | sandbox_reset | same | `POST {store}/api/sandbox/reset` | same | same | same | setup | wipes the shared machine | sandbox / off |
| 19 | schedule_create | page → store (`A:798-800`) | first `scheduleAccessGuard` (`U/connectors.ts`) over the connectors and Google accounts (`S/schedule.service.ts:45-49`), then `POST {store}/api/schedule/create {access, name, prompt, parent, report, schedule, task}` (`U/schedule-tool.ts:87-106`). No token (`st/server.py:1234-1235`: only `rebuild` needs it) | `executeScheduleTool`, no (it reads `connectorsStore` and `toolsStore`) | L AP | runs. The job is saved **unapproved** | yes | writes a job into the store; it cannot run until the desktop app signs it | schedule / off |
| 20 | schedule_list | same | `GET {store}/api/schedule` | same | same | same | yes | none | schedule / off |
| 21 | schedule_update | same | `POST {store}/api/schedule/update` (a change voids the approval, `S/schedule.service.ts:142`) | same | same | same | yes | writes | schedule / off |
| 22 | schedule_delete | same | `POST {store}/api/schedule/delete {id}` | same | same | same | yes | writes | schedule / off |
| 23 | schedule_run | same | `POST {store}/api/schedule/run {id}`. The store refuses an unapproved job (`st/schedule.py:304-305,410`; `st/server.py:19`) | same | same | runs; the "not approved" text is passed back to the model. **Approving** needs the desktop app's native dialog and key (`S/schedule.service.ts:122-139`, `desktop/preload.js:35`) | yes (run); desktop (approve) | none headless | schedule / off |
| 24 | schedule_results | same | `GET {store}/api/schedule/runs?job=&limit=` (`U/schedule-tool.ts:134`) | same | same | same | yes | reads run records | schedule / off |
| 25 | task_add | page → store (`A:794-796`) | `POST {store}/api/tasks/create {details, source, title}` (`U/task-tool.ts:34-63`; `S/tasks.service.ts:28-42`). No token (`st/server.py:1120`) | `executeTaskTool`, no | L AP | runs | yes | writes the task list | tasks / off |
| 26 | task_list | same | `GET {store}/api/tasks` | same | same | same | yes | none | tasks / off |
| 27 | task_update | same | `POST {store}/api/tasks/update` | same | same | same | yes | writes | tasks / off |
| 28 | task_delete | same | `POST {store}/api/tasks/delete {id}` | same | same | same | yes | writes | tasks / off |
| 29 | web_fetch | page → store (`A:774-776`) | `POST {store}/api/web/fetch {url}`, `content-type` only (`S/web.service.ts:13-18`; `U/web-tool.ts:12-20`; `st/server.py:778-779,1061`) → `formatWebReply`. The store allows only public addresses (`st/webtools.py:1-15`) | `executeWebTool`, no | L AP (no card at `folder`) | runs when the group is on | yes (needs the internet) | **internet**: the benchmark answer can be found on the web; strangers' text | web / off |
| 30 | web_search | same | `POST {store}/api/web/search {query, count: 8}` (`U/web-tool.ts:25`). DuckDuckGo by default. Brave if the prefs pick it, with the key in the login Keychain (`st/webtools.py:42-44`) | same | same | same | yes | same. **And a throwaway store on this Mac may read the owner's Brave key**: the Keychain belongs to the macOS user, not to `HOME` [not verified] | web / off |
| 31 | board_show | page: opens the side panel's Board tab (`A:782-788`; `S/board-tools.service.ts:229`; `S/board-show.service.ts:57`) | none | `executeBoardTool`, no | C (board) BG AP | refused: "needs the page" | **page** | none | board / off |
| 32 | browser_open | `bg`: page → store → headless Chromium in Docker (`S/browser.service.ts:26-36`; `st/server.py:723-724,1357`; `st/browser.py:1-10`). `where="app"`: the desktop over IPC (`S/browser.service.ts:52-60`; `desktop/preload.js:38`). With no bridge, an `app` open falls back to `bg` (`S/browser.service.ts:122-125`, `S/browser-fallback.ts`). Dispatch `A:802-811` | `POST {store}/api/browser/run {action: "open", url}`, `content-type` only, no token. Reply `{ok, tab, ...}` → `formatBrowserReply` (`U/browser-tool.ts:65-86,223`) | `executeBrowserTool`, no (`remote-db`, `connectorPermissions` store) | L, SI for `app`, AP | `bg` only: an `app` open falls back exactly as in the app | setup (Docker) | internet; strangers' pages (fenced as data); downloads land in `work/downloads` | browser-hidden / off |
| 33 | browser_snapshot | same | `{action: "snapshot", tab}` | same | same | `bg` tabs only; `app-N` is refused | setup | internet, page text | browser-hidden / off |
| 34 | browser_screenshot | same | `{action: "screenshot", ...}`; the picture becomes media parts (`A:1455-1481`) | same | same | same | setup | same | browser-hidden / off |
| 35 | browser_click | same | `{action: "click", ...}`, `dialog: "accept"` allowed (`U/browser-tool.ts:42,74`) | same | same | same | setup | acts on pages | browser-hidden / off |
| 36 | browser_type | same | `{action: "type", ...}` | same | same | same | setup | can submit forms on the internet | browser-hidden / off |
| 37 | browser_select | same | `{action: "select", ...}` | same | same | same | setup | same | browser-hidden / off |
| 38 | browser_press | same | `{action: "press", ...}` | same | same | same | setup | same | browser-hidden / off |
| 39 | browser_scroll | same | `{action: "scroll", ...}` | same | same | same | setup | low | browser-hidden / off |
| 40 | browser_back | same | `{action: "back", ...}` | same | same | same | setup | low | browser-hidden / off |
| 41 | browser_forward | same | `{action: "forward", ...}` | same | same | same | setup | low | browser-hidden / off |
| 42 | browser_reload | same | `{action: "reload", ...}` | same | same | same | setup | low | browser-hidden / off |
| 43 | browser_go | same | `{action: "go", ...}`; judged as opening a site (`docs/SECURITY.md:104`) | same | same | same | setup | internet | browser-hidden / off |
| 44 | browser_eval | same | `{action: "eval", ...}`: runs JavaScript in the page | same | same | same | setup | runs code in strangers' pages (hidden browser, signed out) | browser-hidden / off |
| 45 | browser_tabs | the store for `bg`; the `app` tabs are listed only under Always allow (`S/browser.service.ts:94-110`) | `{action: "tabs"}` | same | same | lists `bg` only | setup | low | browser-hidden / off |
| 46 | browser_close | same as 32 | `{action: "close", tab}` | same | same | `bg` only | setup | low | browser-hidden / off |
| 47 | browser_wait | same | `{action: "wait", ...}` | same | same | same | setup | low | browser-hidden / off |
| 48 | browser_find | same | `{action: "find", ...}` | same | same | same | setup | low | browser-hidden / off |
| 49 | browser_hover | same | `{action: "hover", ...}` | same | same | same | setup | low | browser-hidden / off |
| 50 | browser_show | the desktop only: it brings an `app-N` tab forward (`U/browser-tool.ts:149-151`) | none | same | SI AP | refused: "needs the desktop app" | **desktop** | none | browser-visible / off |
| 51 | browser_upload | the desktop only (`U/browser-tool.ts:177`); the store picks the file first: `POST {store}/api/chats/<id>/browser-upload` with TOKEN (`S/browser.service.ts:115-121`; `st/server.py:5`) | none headless | same | SI (its own Upload level) AP | refused: "needs the desktop app" | **desktop** | would send a file to a website | browser-visible / off |

**Beyond the 51** (the app can offer these, but not by default or not in every chat):

| Tool(s) | Runs where | Headless call | App gate | Headless | Feasible | Risk | Group / default |
|---|---|---|---|---|---|---|---|
| search_chats | page → store (`A:750-752`; `S/search-chats.service.ts:123,130`). Off by default in the app (`S/migration.service.ts:837`; `T:152`) | `GET {store}/api/search/messages?<query>`, plus the workspace's chat list | L AP | runs; `--no-search-chats` turns it off | yes, **wired** (`cli/tools/search-chats.ts`) | reads **other chats in the same workspace**: contamination if one store holds several benchmark questions | memory / on (owner: the memory set) |
| board_hide | page panel (`S/board-tools.service.ts:232`; `S/board-hide.service.ts:26`) | none | C BG AP | refused: "needs the page" | page | none | board / off |
| board_read | saved board when no live one: `GET {store}/api/chats/<id>/board` (`S/board.service.ts:4,28`; `S/board-tools.service.ts:74-75`) | as listed | C (Always allow by default, `docs/SECURITY.md:105`) | runs; offered only when the chat has a board (`T:367`) | yes | strangers' text possible | board / off |
| board_edit | `PUT {store}/api/chats/<id>/board` with TOKEN, then a check that it landed (`S/board.service.ts:5`; `S/board-tools.service.ts:93-107`) | as listed | C BG (an edit of the person's own shapes asks) | runs model-only edits; refused when it would touch the person's shapes | yes (after the board code moves to core) | writes the chat's board file | board / off |
| board_remove | same | same | C (Needs approval by default) BG | refused (a card) unless approved by flag | yes | removes shapes | board / off |
| Google, 12 tools (`google_accounts`, `gmail_search`, `gmail_read`, `calendar_list`, `drive_search`, `drive_read`, `sheets_info`, `sheets_read`, `sheets_search`, `sheets_update`, `contacts_search`, `tasks_list`: `U/google-tool.ts:11`) | page → store (`A:770-772`; `S/google.service.ts:22-30,45-63`); offered only with a connected account (`T:182`) | `POST {store}/api/google/tool {tool, args, convId}` with TOKEN (`st/server.py:733-734,1299-1300`) | C (source `google`; `T:553`) | reads run under the store's saved level; `sheets_update` only **prepares** a change, which the desktop app must sign (`st/server.py:40`) | reads: setup (a connected account, which means real personal mail); `sheets_update`: desktop | **secrets and private data**: never in a benchmark | connector / off |
| Computer control, 8 tools (`U/computer-tool.ts:10-19`) | the desktop only, over IPC `desktop:computer` (`S/computer.service.ts:10-30`; `desktop/preload.js:33`); offered only when switched on and inside the desktop app (`T:185`) | none | the desktop asks before risky steps (`docs/SECURITY.md:106`) | refused: "needs the desktop app" | **desktop** | operates real apps on the Mac | computer / off |
| MCP servers' tools | page: the MCP SDK over WebSocket, Streamable HTTP or SSE, optionally through a CORS proxy (`A:820-826`; `S/mcp.service.ts:1-15`) | the MCP protocol to the configured server | C (source `mcp-<id>`; `T:551`), and AP does not apply (`A:1230`) | runs under the throwaway store's saved level; refused on Needs approval | setup: the SDK runs in Node. The store's own MCP client (`st/toolsources/mcp_client.py:1-12`, Streamable HTTP only) has **no HTTP route to call a tool** (`st/toolsources/routes.py:3-5`), so it cannot be reused over HTTP | external servers; secrets in headers | connector / off |
| Custom JSON tools (`T:195`) | definitions only; a call goes to the MCP branch (`A:820`) [read: no custom executor found] | none | AP | refused | none to reuse | n/a | off |
| background_task | llama-server, only when it serves it (`enums/tools.enums.ts:56`) [not verified: which runtimes serve it] | common llama-server call | like the shell | like the shell | setup | like the shell | shell / off |

**Count:** 11 of the 51 are wired in the CLI today: rows 1-5 (writes are opt-in) and rows 8-13 (get_datetime, notebook x4, output_read). search_chats is wired too, but it is not in the 51. Another 36 work headlessly once their executor is in core:
- 6 (get_info; the core version replaces the page fallback)
- 7 (the shell, which needs the macOS fence)
- 14 (read_media, which needs a multimodal model)
- 16-18 (the sandbox, which needs Docker)
- 19-30 (schedule, tasks, web)
- 32-49 (18 hidden-browser tools, which need Docker)

**4 cannot run without the page or the desktop app:** 15 (run_javascript, the page), 31 (board_show, the page), and 50-51 (browser_show and browser_upload, the desktop). 11 + 36 + 4 = 51. One step inside a headless-ready tool also needs the desktop: approving a job before `schedule_run` can run it.

## 3. How to make them ALL available without reimplementing

### 3a. The smallest shared layer

In `ui/lib/agent-core` (`@margin/agent-core`, the package from the parent plan, section 2):

```ts
export interface ToolTransport {
  store: { url: string; fetch: typeof fetch; pageToken(signal?: AbortSignal): Promise<string>; resetToken(): void };
  llama: { url: string; fetch: typeof fetch; headers(): Record<string, string> };  // UI: getJsonHeaders() (auth); CLI: content-type (+ api key if given)
  log(event: string, conv: string | null, fields: Record<string, string | number | boolean>): void;  // UI: runlog.logEvent; CLI: an event line
}
export interface ToolCtx { conversationId: string; folder: string | null; signal?: AbortSignal; update?(live: string): void }
export interface ToolExecutor { names: readonly string[]; run(name: string, args: JsonObject, ctx: ToolCtx): Promise<{ content: string; isError: boolean }> }
export interface PagePort { runJavascript?(code: string, timeoutMs: number, signal?: AbortSignal): Promise<SandboxReply>; board?: { show(chat: string): Promise<string>; hide(chat: string): Promise<string>; live(chat: string): LiveBoard | null } }
export interface DesktopPort { browser?(action: string, req: JsonObject, signal?: AbortSignal): Promise<JsonObject>; computer?(action: string, args: JsonObject): Promise<JsonObject>; approveJob?(id: string): Promise<ApproveOutcome> }
```

- **Move the pure halves** (each imports only the enums and types barrels, which the parent plan's step S1 narrows): `U/web-tool.ts` (54 lines), `U/task-tool.ts` (135), `U/schedule-tool.ts` (290) with `U/connectors.ts` (186, no imports), `U/sandbox-machine-tool.ts` (139), `U/browser-tool.ts` (326) with `browser-downloads`, `browser-hints` and `project-files`, `U/google-tool.ts` (391), `U/computer-tool.ts` (156, request and format only), `U/shell-tool.ts` (77, the definition), `U/folder-scope.ts` (170, no imports: it replaces `cli/tools/private-paths.ts`), `U/download-fence.ts` (138; it also needs `freshToken` and `LINE_END` from `S/ask-parts.ts`), `U/media-content-parts.ts` (101), `U/board/*`, and `U/browser-info.ts` (with the OS passed in instead of `$app/env`). Import lists checked [read]. Clean Node imports after the move [not verified: not probed].
- **Move the executors** (the transport bodies of `S/web.service.ts`, `S/tasks.service.ts`, `S/schedule.service.ts:25-66`, `S/sandbox-machine.service.ts`, `S/output.service.ts`, `S/notebook.service.ts:28-45`, `S/search-chats.service.ts:100-177`, `S/shell.service.ts:60-232`, `S/tools.service.ts`, `S/read-media.service.ts`, `S/google.service.ts:22-63`, `S/browser.service.ts`) into core executors that take a `ToolTransport`. Each UI service keeps its exported name and signature as a thin adapter: it builds the transport once from `STORE_URL`, `createUiToken` and `logEvent`, and calls the core executor. The two things that read Svelte stores today get passed in as arguments instead: the schedule's connector list (`connectorsStore.list`) and the browser's signed-in setting for `browser_tabs` (`connectorPermissions.check`).
- **The CLI** builds one `ToolTransport` from `cli/store-http.ts`, which already gets the page token from a store started with `--allow-origin http://margin-cli.localhost` (`cli/store-http.ts:5,104-120`, `cli/stack.ts:107-108`). It then registers the executors for the groups the policy turns on and deletes `cli/tools/files.ts`, `output.ts`, `notebook.ts`, `search-chats.ts` and `private-paths.ts`.
- **A tool whose port is empty** (`run_javascript`, `board_show`/`board_hide`, `browser_show`, `browser_upload`, `app-N` calls, computer, `approveJob`): the core executor returns `Not available in margin-cli: <tool> needs <the page | the desktop app>, which this headless run does not have. ...`, the same sentence shape as `cli/tools/refusal.ts:13-15`. The refusal then lives in one place for both clients. The UI never sees it, because it always fills the ports.
- **The gate order** (section 1) is not moved by this plan: that is the parent plan's step S7 (HIGH). The CLI keeps calling the core pieces it already uses (`LoopGuard`, `MemoryBudget`) and adds `approvalPlan` (`U/tool-approval.ts`, already in core), `decideCall` (`U/connector-permissions.ts`, 248 lines, types only) and `blockedPrivatePaths` from the moved `folder-scope.ts`.

### 3b. Order, done-tests, cost and what can run in parallel

Every done-test runs on a **throwaway stack**: the store on a free port with a temporary `MARGIN_DATA_DIR` and `HOME`, the CLI origin allowed (`cli/stack.ts`), and a scripted model server that sends exactly the tool call under test and then a final answer. The test asserts three things: the request the store or llama-server received (method, path, headers, body, from a recording fetch); the tool message in the model's next request; and, for a refusal, that **no** request reached that route. The guard tests that already exist must stay green: nothing touches ports 8123, 8124, 6026 or 8888, or the live folders (`cli/guard.ts:36-46`). Costs are **estimates**: S is under half a builder day, M is one to two days, L is more.

| Step | What | Done when (deterministic) | Cost (estimate) | After / parallel |
|---|---|---|---|---|
| W0 | `ToolTransport`, `ToolExecutor`, `PagePort`, `DesktopPort` in core; move the pure modules listed in 3a; a boundary test (no `svelte`, `$app`, `#lib`, `import.meta.env`, `window` in core) | the boundary test is green; the existing UI unit tests for each moved util pass unchanged when re-pointed at core; `npm run build` for the chat app is green | M | first; blocks the rest |
| W1 | The memory set on core executors: notebook x4, output_read, search_chats, get_datetime, read_file, grep_search, file_glob_search. The UI services become adapters; the CLI copies are deleted | the CLI e2e and the parity test from the parent plan (section 5) are green with no golden changed; a test fails if `cli/src/tools/` contains `fetch(` | M | after W0, alone (it touches the same files as W2) |
| W2 | files-write on core, plus the download fence on reads (`A:738`): the CLI does not apply it today | a scripted `write_file` inside the folder writes and the store kept the old version; one outside the folder is refused with no request to llama-server; a read of a `work/downloads/` file comes back fenced | S | after W1 |
| W3 | web_fetch, web_search | `web_fetch http://127.0.0.1:9/` gives the store's "not a public address" refusal (the store's `Fetcher` is strict on purpose, `st/webtools.py:15-17`), and the recorded request is `POST /api/web/fetch {url}`. With the group off: the refusal text, and no request. No internet needed | S | after W0; in parallel with W4 |
| W4 | task_add, task_list, task_update, task_delete | `task_add` then `task_list` in one run; `GET /api/tasks` on the throwaway store shows the row | S | parallel with W3 |
| W5 | schedule x6 (pass the connector list in) | `schedule_create` leaves a job with `approved: false`; `schedule_run` passes back the store's "not approved" text and no run record appears | S to M | after W3 or W4 |
| W6 | exec_shell_command through the fence, plus `POST /api/workspace` on the throwaway store | `pwd` prints the real path of `--folder`; `touch ../outside` gives `fence_refused`; `once` is always `[]`; on a store whose fence answers 503 the CLI gets the app's own "unavailable" text. **HIGH review** (it runs code) | M | alone (HIGH: one builder) |
| W7 | sandbox_check, sandbox_run, sandbox_reset | with Docker present: `sandbox_check` reports ready, and `sandbox_run "echo ok"` gives `ok` with exit 0. Without Docker: the store's own error text. The test says which case ran. Never skipped silently | M | after W0; one builder for W7 and W8 (both Docker) |
| W8 | 18 hidden-browser tools (move `browser.service.ts`; the `app` side goes through `DesktopPort.browser`, which is empty in the CLI) | `browser_tabs` gives "No tabs are open."; `browser_open http://127.0.0.1:9/` is refused by the egress proxy; `browser_show` and `browser_upload` give the refusal with **no** store request; `where="app"` falls back to the background browser and says so. A real page load is a manual check: it needs the internet, so it is not deterministic | M | after W7 |
| W9 | read_media | the scripted model server, advertising vision, gets the image parts in the next request; with a text-only model the tool is not offered | S | parallel with W5 |
| W10 | board_read, board_edit, board_remove on the saved board | a board seeded through `PUT` with TOKEN; `board_read` returns its text; `board_edit` adds a shape; `board_remove` is refused (Needs approval) with no `PUT`; `board_show` gives the page refusal | M | after W0 |
| W11 | MCP: move the stateless `MCPService` into core, with the server list read from the throwaway store's prefs | a fake Streamable-HTTP MCP server on 127.0.0.1 with one echo tool: at Always allow the call returns the echo; at Needs approval it is refused with no MCP request | M to L | last; whether `MCPService` imports cleanly after S1 is [not verified] |
| W12 | Google reads | only against the store's existing Google test fakes, if there are any [not verified]; never with a real account | M | deferred until the owner asks |
| W13 | run_javascript in headless Chromium, through `PagePort.runJavascript`, using `S/sandbox-harness.ts` as it is | `run_javascript "1+1"` gives `2`; a `fetch()` inside is blocked by the harness's CSP | M | optional, last |

Parallel within the two-builder limit: after W0, run W3 and W4 together, then W5 and W9, then W7+W8 as one builder next to W10. W1 and W2 are one builder. W6 runs alone because it is HIGH.

### 3c. What cannot be reused without the desktop app

- **The visible browser** (`app-N` tabs, `browser_show`, `browser_upload`, signed-in reading, acting, running code): Electron's own browser window, reached only through `window.desktop.browser` (`desktop/preload.js:38`).
- **Computer control** (8 tools): `window.desktop.computer` (`desktop/preload.js:33`), and never offered outside the desktop (`T:185`).
- **Approving a scheduled job**: a native dialog, signed with a key that stays in the app (`S/schedule.service.ts:122-139`).
- **Approving a Google Sheets change**: the desktop's signature (`st/server.py:40`).
- **Needs the page but not Electron:** `run_javascript` (iframe and Worker), and `board_show`/`board_hide` (the side panel).

**What the CLI does:** it refuses with the reason named in one sentence (3a), and the event line records `refused: true` with the need. Asking for such a group (`--tools browser-visible` or `computer`) exits 2 with the same words, as `--tools` already does for unknown groups (`cli/tools/refusal.ts:41-44,73-78`).

**An attach-to-running-app mode is possible, but only later and not for benchmarks.** A pattern for it exists: the store already has a queue that the desktop app long-polls, so scheduled runs can use the signed-in browser (`st/bridge.py:1-15`). That queue has **no HTTP route to add a request, by design** (`st/bridge.py:13`). Attach mode would need a new, authenticated route on the store the app is connected to, which is the owner's live store. That is HIGH-risk security work, and the benchmark must never touch that store. Computer control has no queue at all. My recommendation is not to build it now.

## 4. (a) The folder the CLI is opened in

**What the app does** [read]:
- A chat works in one folder: the one you opened, or a folder of its own (`docs/SECURITY.md:110`). The page sends that folder as `x-tool-cwd` (`A:658-665` `cwdFor`: the chat's `cwd`, else its own `work/` folder) and as `folder` to the guard (`A:1545-1567`).
- Inside that folder the guard answers `allow` (`st/folderguard.py:15-16,197-199`). At the default level that means **no card, for reads and for writes** (`U/tool-approval.ts:39-41`). At the `ask` level each tool still asks until it is always-allowed (`gates.svelte.ts:150`).
- **Attached folders** are different. A folder attached to the project at level *ask* (the default when attaching) is a working folder but **gets no access from that**: the card still asks. A folder at *always* is covered with no card (`docs/SECURITY.md:113`; `st/guardscope.py:8-9`). "Always allow" on the card is the only way to add *always* (`A:1390-1402`, `POST /api/folderguard/allow` with TOKEN, `st/server.py:1562-1584`).
- The store checks the folder for the file tools only by what the client sends (`st/server.py:1569-1571`: any absolute path). The shell instead uses the store's global workspace (`st/server.py:901`). That workspace is set by the desktop's "Open folder" through `POST /api/workspace` (`desktop/store-token.js:13-19`). `Workspace.set` checks only that the folder exists (`st/workspace.py:206-213`). The rule "not the home folder, not the whole disk, not the data folder" is applied when attaching (`docs/SECURITY.md:116`) and in the fence's write list (`st/fence_scope.py:6-9`), not in `set`.

**What the as-built CLI already does** (7d87739e): the working folder is `--folder`, else `--chat-folder` (the chat's own `work/`), else the chat's stored `cwd`, else `process.cwd()` (`cli/ask.ts:72-90`, `cli/cli.ts:78,112`). It refuses `/`, the home folder, and any folder that is, holds or lies inside a live Margin folder (`cli/guard.ts:91-99`). It stores the folder as the new chat's `cwd`, as the app does (`cli/ask.ts:85`).

**Proposed mapping** (mostly confirming what is built, plus three additions):
1. `margin-cli --folder DIR` (default: the current directory) resolves the real path and sets it as **the chat's `cwd`** when the chat is made. It is sent as **`x-tool-cwd`** on every llama-server call and as **`folder`** to `POST /api/folderguard/check`. Inside it, reads run with no prompt, exactly like the app's opened folder. Writes still need `--tools files-write`: the folder grants place, the policy grants writing.
2. **Not attached** to the workspace's folder list (`folders.json`). Attaching at *ask* would change nothing, and attaching at *always* would grant more than the app's opened folder gets. The CLI never calls `POST /api/folderguard/allow`.
3. **Addition:** when the shell group is on, the CLI also sends `POST {store}/api/workspace {path: DIR}` with TOKEN on the **throwaway** store, because the shell reads the global workspace, not the chat's `cwd`. It refuses to start the shell if that store's workspace is already a different folder (one shell run per store at a time).
4. **Addition:** add the target store's own data folder (from `GET /api/memory?conv=` → `dataDir`, already read in `cli/tools/index.ts:113`) to the refused set, along with the live folders. Today a `--folder` that holds the **throwaway** store's temporary data folder is caught only by the store's private-path block, one call at a time.
5. **Safety rules, all of them enforced before the chat is made:** never `/`; never the home folder; never a folder that is, holds or lies inside `~/.margin`, `~/.llama-ui-lab` or the `Application Support` folders (`cli/guard.ts:38-46`); never the target store's data folder; never the owner's running clone (add `~/Documents/Github/llama-ui-lab` to the live list as a **default for benchmark runs**; question 2).

## 5. (b) Which tools write memory

"Memory" here means the files and notes the model is shown later: `me/` notes, the project's notes, this chat's folder (pins, episodes, notebook), and the store's search index.

| Writes memory | How | Limits |
|---|---|---|
| write_file, edit_file | can write `me/rules.md` and `me/progress.md`, the project's `rules.md`, `progress.md`, `notes.md` and `notes/**`, and files in this chat's folder | never `me/notes.md`, `me/history/` or other `me/` files; never `episodes/`, `pins.jsonl`, `pins.older.jsonl` or `job.json` (`st/jobguard.py:1-30`) |
| exec_shell_command | can write in the opened folder, this chat's `work/` and folders attached at *always* | the chat folder itself (pins, episodes, jobs) is never writable (`st/fence_scope.py:6-9`) |
| board_edit, board_remove | write the chat's board file (`PUT /api/chats/<id>/board`) | the board is chat data that the model later reads as fenced data |
| schedule_create/update/delete, task_add/update/delete | write the store's job list and task list | not notes; a job's own `rules.md`/`progress.md` come later through the file tools (`st/jobguard.py`) |
| browser_* (hidden), sandbox_run | downloads land in this chat's `work/downloads` (browser); the sandbox writes its one shared folder (`st/sandbox.py:10-12`) | not notes |

**Read only:** notebook x4 (all GETs; `notebook_resume` too), search_chats, output_read, read_file, grep_search, file_glob_search, read_media, get_datetime, get_info, web x2, schedule_list/results, task_list, board_read.

**Not a tool at all, but writes memory after every reply:** notebook sync, `POST /api/notebook/sync` and `/summarize` (`S/notebook.service.ts:12-18`); automatic pins, `POST /api/pins/observe`; compaction episodes, `POST /api/episodes`. These are the after-reply steps that the parent plan's `ingest` and `ask` already run (parent plan, sections 1a and 4). There is **no pin tool** and **no notes tool** in the model's list. `POST /api/memory/me-note` and `/api/pins/add` exist but need TOKEN and are only called by the person's own actions in the page [read].

## 6. Gaps in the as-built CLI found on the way

1. **Copied transport** (section 0, point 3). Fixed by W1.
2. **No download fence** on reads (`A:738`, `U/download-fence.ts:121`). It does no harm in the memory set, because a throwaway store has no downloads. It is needed before the hidden browser (W2).
3. **Different error text**: the app's `apiFetch` throws on a non-2xx answer from llama-server, and `executeTool` turns that into `Error: <message>` (`U/api-fetch.ts:83-87`, `A:1441-1447`). The CLI writes its own `Error: llama-server said <status>: ...` (`cli/tools/files.ts:53`). A parity request after a failed call would differ [read; not compared byte for byte]. Fixed by W1, because both clients then use the same executor.
4. **No auth header** to llama-server: the app sends `getJsonHeaders()` (`U/api-fetch.ts:67`), which adds `Authorization: Bearer <apiKey>` when an API key is set (`U/api-headers.ts:8-14,20-24`). The CLI sends only `content-type`, so a llama-server started with an API key would refuse its tool calls. The fix is the `llama.headers()` port in 3a.

## 7. Open questions for the owner

1. **Is the shell allowed in the CLI at all?** Its reads are not fenced (`st/folderguard.py:20`), so it can read any file you can, including benchmark answers. *Recommended:* yes, as the opt-in group `shell`, refused in every benchmark run.
2. **Should `--folder` default to the current directory in benchmark runs too?** Started from the repo, the model could grep the dataset. *Recommended:* the current directory stays the default for interactive use. The benchmark harness always passes `--chat-folder`, `run_start` records where the folder came from, and a test fails if a benchmark run's folder came from the current directory. The live clone is also on the refused list.
3. **Should a flag let a headless run say yes where the app would show a card?** *Recommended:* only `--approve <group>` for the tool-level card (the `ask` level, or a connector or board tool at Needs approval) on the throwaway store. Never for a call outside the folder, never for an unfenced shell, never for Google changes.
4. **Should web, sandbox and the hidden browser be allowed in LongMemEval?** *Recommended:* no, they stay off for that benchmark, because the answers can be looked up. They are allowed for other evaluations that name them.
5. **Build the shared executors (W0, W1) before adding any more tools?** *Recommended:* yes. Any tool added before W0 is one more copy of app code, which is exactly what you asked to avoid.
