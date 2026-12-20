# Context tab: history

The plan is [docs/plans/context-panel.md](../plans/context-panel.md). This page keeps the whole plan as it stood before C-283, so the new plan can be short: the old status and "Build status" paragraph, the wireframe, the row table with its data column, the screens, the counting table, the slice table with files and tests, the risk table, the stale-copy list, the maintainer answers and the open questions with their recommendations.

Word for word: everything below, from the old status line to the end of the old file (about 175 lines). Only the headings changed: each is one level lower, and the numbered ones start with "Old section".

Not word for word: nothing. The new plan is a rewrite and a shortening of the same text, in the plan's own words.

Read this page as a log. Where a line here disagrees with the code, the code and the plan win. Known differences from the code today:
- The Context tab has the auto-compact PICKER (maintainer answer Q2). The old open question 2 recommends a plain line; the maintainer chose the picker.
- The diagram is `docs/images/context-01-tab.png` and `.svg` (the old slice C5 says `context-01-panel`).
- The shared function is `promptNoteParts` and `joinNoteParts` in `utils/prompt-parts.ts`, not `buildPromptParts()`.
- The screens for Messages, Tools, System prompt, Folder description and Summary of earlier were planned and are not built.
- "Old section 7", C3: the Memory page (slice 5) is built.

Status: partly built (see "Build status" below). Written 2026-12-09.

Maintainer request (2026-12-09), verbatim: "can we build something that can let me see whats in the context like this [Claude desktop's side panel 'Context': a stacked colour bar '26% used 103.1K / 400K', 'Auto-compact at Auto (400K)' picker, then rows with colour square, name, tokens, percent: Messages, MCP tools, System tools, System prompt, Skills, MCP server instructions, Custom agents, Autocompact buffer, Free space, deferred tools, expandable lists (MCP tools 32, etc.), 'Compacted Nov 29'; also above it an Environment block: folder, branch, Instructions, Memory] so on the side bar like this too if it makes sense. i know llama has one already but i want us to extend and add more of the details. like what is using from the memory tree or memory everything you think useful i can get".

**Build status: C1 and C2 built (PR #113). C3 (Memory screen: scope rows, files, read budget, nodes opened) and C4 ("Last compacted" with before and after tokens, "Next to drop") built (PR for `feat/context-c3`). The Pins row is built (pins P2 and P5: the prompt's own row, named Pins, with the store's "N of 30"; it folds open in place (C-205): the chat's active pins with Edit and Remove (Undo for about 10 seconds) and an "Open all pins" link to the Memory page for the long view and the older pins). Not built: the screens for Messages, Tools, System prompt, Folder description and Summary of earlier (3.2). Formatting follows section 4 (template of the whole next request).**

### Old section 1. In one paragraph

A new **Context** tab in the side panel, for every chat. At the top: one stacked bar, "26% used, 8.4K of 32K", and where the chat compacts by itself. Under it: one row per part of the prompt (system prompt, notes, tools, messages, ...), each a colour square, a name, tokens and percent. A row with more inside opens its own small screen in the tab (with a back arrow); an item that has its own page elsewhere (a memory file, a summary-tree node, a tool result in the chat) goes there. Counts come from the model server's real tokenizer (`/tokenize`); anything we can only guess is marked "about". It is computed when the tab opens and after each reply, never while a reply streams. The gauge by the message box stays; clicking it opens this tab.

### Old section 2. What exists today (read from the code)

| Thing | Where | What it means for us |
|---|---|---|
| Context gauge | `ChatForm/ChatFormContextGauge/*` (dial, popover `ContextGaugePanel`, phone drawer `ContextGaugeDrawer`), hook `hooks/use-context-gauge.svelte.ts`, numbers from `stores/chat/context-stats.svelte.ts` | Gives ONE total: used = last reply's `prompt_n + cache_n` (+ output) from the server's timings, total = `n_ctx` from `/props`. Exact, but only for the last request and with no parts. Has the Compact button. |
| Gauge colours | `context-gauge.ts`: WARNING at 80% uses `text-fg-warning` / `bg-fill-warning`, which are `--amber-650` / `--amber-400` (`lib/ui/.../tokens/semantic.css:40,53`) | **Breaks the no-amber rule (AGENTS.md).** Fixed in C2 (section 5.3). |
| Side panel | `side-panel/SidePanel.svelte`, `stores/side-panel.svelte.ts` | Tabs Files, Browser, Tasks, Logs; Runs only while a run chat is open (`runRef`). Not rendered on phones (`routes/+layout.svelte:548`). Files already has the "row opens a screen with a back arrow" pattern (`FileViewer onback`). |
| Prompt assembly | `services/chat.service.ts:118` `withLearningNotes`, called at `:1007` | **The UI builds the request, not the store.** System message = default principles (or the person's own), learning notes (`learningMemoryText`), folder description (`workspaceText`), connected sources, pins (`heldPinsBlock`, `services/pins.service.ts`), job connectors. Then `fitToContext` (`utils/context-fit.ts`) stubs old tool results above 85% of the window. |
| Tool list | `stores/tools.svelte.ts`, frozen per chat (`frozenNotes`, `offeredNames`); sources BROWSER, SERVER, CUSTOM, MCP | Sent as the request's `tools`; the chat template renders it into the prompt, so its text is not in our messages. Public vs private output: `store/src/chatstore/privacy.py`. |
| Notes loader | `GET /api/memory?conv=&window=` (`store/.../memory.py`), held by `services/learning-memory.ts` | Returns the joined text only. `load_memory` already knows each file it read (`used`) and its budget (`budget_chars`, 12% of the window, 1/3 me/, 2/3 chat). |
| Folder description | `GET /api/workspace` (`STORE/workspace.py`, `workspace_notes.py`) | Path, two-level map, AGENTS/CLAUDE/README, (a chat with no project also the old `NOTES.md`, read-only). Joined text only. |
| Compaction | `constants/compaction.constants.ts`: auto at 70% (`AUTO_THRESHOLD`), request cap 85% (`REQUEST_LIMIT`), frame cap 2.5K, kept steps 5 / 3K tokens; node fields `kept`, `ledger` (`types/database.d.ts:171`) | No "tokens before / after" is kept on the node. |
| Summary tree (PR #109, `feat/summary-tree`, open) | `memory_tree.py`, `GET /api/memory/tree?conv=`, `GET /api/memory/node?conv=&id=`; manifest in the frame; `utils/memory-budget.ts` (2 notes, 1 exact-words lookup per run) in the agentic store | Gives the manifest and the per-run read budget. The budget counter is private to the run today. |
| Plans | `memory-v2.md` §7 (what enters the prompt), §10 and 10.1 (Memory page = slice 5, built); `workspaces.md` §5 (budget 1/4 me/, 1/4 project, 1/2 chat, W3) | The Memory rows depend on W3 (slice 5 is built). |
| Token estimate | 3.5 chars per token x `tokenScale()` (`utils/token-scale.ts`), images 1000 each | Fallback only. No code calls `/tokenize` today. |

What the Claude panel shows that maps to us: Messages, tools (MCP and system), system prompt, "MCP server instructions" (our connector notes), memory, autocompact buffer, free space, "Compacted Nov 29", and the Environment block (folder, branch, instructions, memory). Skills, custom agents and deferred tools have no counterpart in Margin, so no row for them (no stubs).

### Old section 3. What is in the tab

Rule 22 / KI-78 applies: the first screen is a list of labels with one short line each. Everything else is one tap away.

#### Old section 3.1 First screen

```
+------------------------------------------------+
| Context                         [Compact now]  |
| [#####|###|##|########|.....|  free     ]      |
| 26% used   8.4K of 32K                         |
| Compacts by itself at 70% (22.9K)              |
|                                                |
| Environment                                    |
|  Folder      ~/code/shop   on main          >  |
|  Instructions  AGENTS.md, README.md         >  |
|                                                |
| In the prompt                                  |
|  [] System prompt          1.1K   3%        >  |
|  [] Memory notes           2.3K   7%        >  |
|  [] Folder description     1.9K   6%        >  |
|  [] Pins  3 of 30           120  <1%        > |
|  [] Connected accounts      80   <1%           |
|  [] Tools (31)             4.0K  12%        >  |
|  [] Summary of earlier     1.4K   4%        >  |
|  [] Messages               9.6K  30%        >  |
|  [] Formatting              310   1%           |
|  -- Room for the answer    4.8K  15%           |
|  -- Free space            12.0K  37%           |
|                                                |
|  Next to drop: 3 old tool results (2.1K)    >  |
|  Last compacted Tue 14:02, 21K -> 4K        >  |
+------------------------------------------------+
```

Row meanings and why each helps:

| Row | What it is | Why it helps | Data |
|---|---|---|---|
| Headline bar + "N% used, X of Y" | the prompt the NEXT message would send, by part; Y = `n_ctx` | see at once what is taking the room | UI knows; counts new (C2) |
| "Compacts by itself at 70%" | `AUTO_THRESHOLD x n_ctx`, or "Auto-compact off" when the setting is off. A plain line, not a picker (Q2) | know when the chat will be summarised | UI knows |
| Environment: Folder | path of the opened folder, plus git branch | which folder the model is working in | path: UI knows; branch: **new** (store reads `.git/HEAD`, C1) |
| Environment: Instructions | the folder's AGENTS/CLAUDE/README names that went into the description | which house rules the model got | **new**: parts from `/api/workspace` (C1) |
| System prompt | default principles or the person's own system message | big own prompts are a common hidden cost | UI knows |
| Memory notes | me/, project notes (after W3), this chat's notes; job notes in a run chat | what the model knows about you and this chat | **new**: per-file parts from `/api/memory` (C1) |
| Folder description | map + instructions + working notes | often the biggest surprise | **new** parts (C1) |
| Pins | `heldPinsBlock` | small, but shows pins really go in | UI knows |
| Connected accounts | connected-sources line + job connectors line | shows connector notes cost | UI knows (count only, see section 6) |
| Tools (N) | the chat's frozen tool list | tools are a fixed cost on every message | UI knows names; count new |
| Summary of earlier | only after a compaction: summary, ledger tail, manifest | shows what replaced the old messages | UI knows (node content, `ledger`; manifest after #109) |
| Messages | user, assistant, tool results actually sent (after `fitToContext`) | the part that grows | UI knows; count new |
| Formatting | real prompt size minus the parts (chat template tokens) | makes the parts add up to the real total, honestly | by subtraction (section 4) |
| Room for the answer | 15% above the 85% request cap | why "free" is not all usable | UI knows |
| Free space | the rest | | UI knows |
| Next to drop | what `fitToContext` would stub next, or what the next compaction would fold | no surprise when old results vanish | UI: dry run of the same functions (C4) |
| Last compacted | when, tokens before -> after, steps kept | answers "what happened to my chat" | when/kept: UI knows; before/after: **new field** on the node (C4) |

#### Old section 3.2 Screens one tap away (in the tab, back arrow at top)

Each is a plain list: label + one short line + tokens. A row with its own page elsewhere goes there (feedback "no inline expanding").

- **Messages**: three rows (Your messages, Answers, Tool results) with tokens; then "Biggest tool results" (tool name, when, tokens; up to 10). Tapping one scrolls the chat to that message and highlights it. Stubbed results show "removed to fit".
- **Tools (31)**: grouped by where they come from (Built in, Margin store, Custom, each MCP server), tokens per tool, a "private output" mark (words + a lock shape) for tools whose output is private. Tapping a server opens its Connectors page; a built-in tool has no page, so its row does not navigate.
- **System prompt**: which one is in use (default or yours) and its size; "Edit" goes to the Settings place where it is set.
- **Memory notes**: rows per scope, then per file: `me/rules.md 640`, `me/progress.md 210`, `chat/rules.md 90` ... A file cut to its budget says "cut to fit, full copy kept". Then (after #109) "This question: notes read 1 of 2, exact-words lookups 0 of 1" and the nodes opened in this run. A file opens the Memory page on that file (slice 5); until slice 5 ships it opens in the Files viewer read-only. A node opens `/memory/chat/<id>/node/<nid>`.
- **Summary of earlier**: summary, ledger tail, manifest, each with tokens; "Open the stored parts" goes to the Memory page's chat view.
- **Folder description**: map, each instruction file, working notes, with tokens; a file opens in the Files viewer.
- **Last compacted**: when, before -> after, steps kept as written, how many tool lines went into the ledger, and "Open the summary" (scrolls to the compaction node).

### Old section 4. How each number is got, and how exact it is

| Count | How | Exact? | Label |
|---|---|---|---|
| Total (Y) | `n_ctx` from `/props` (already fetched) | exact | none |
| Used, after a reply | last reply's `prompt_n + cache_n` (already in `contextStatsStore`) | exact for the last request | none |
| Each text part (system prompt, notes, folder, pins, connector lines, summary, each message) | `POST /tokenize {content}` on the model server, one call per part, cached by a hash of the text | exact for that text | none |
| Tools | `POST /apply-template` with and without `tools`, tokenize both, take the difference (C2 must check that this llama-server build accepts `tools` there) | exact if supported | else tokenize the JSON, label "about" |
| Formatting | (tokenize of `/apply-template` for the whole request) minus the sum of the parts | exact | none |
| Images | 1300 each (`TOKENS_PER_IMAGE`, measured: about 1,280 per megapixel) | estimate | "about" |
| Model not loaded, or `/tokenize` fails | 3.5 chars per token x `tokenScale()` | estimate | every row shows "about" and a line "Rough counts: the model is not loaded" |
| Per-file memory sizes | store returns chars per file; UI tokenizes the file's text slice from the same response | exact | none |

Before the first reply, "used" is the would-be request from the parts (exact if tokenized). After a reply, the headline uses the server's real number and the parts are scaled into it, so the bar never disagrees with the gauge.

**Cost.** Computed only when the tab is opened and once after each reply finishes (never while streaming, never on a timer). Parts that do not change within a chat (system message, tools: they are frozen) are counted once per chat; each message once, keyed by id and length. So after a reply only the new messages are tokenized: a few ms. `/tokenize` does not take a generation slot; C2 measures it on a 100K-token chat while another reply streams and must show it adds no visible delay. In router mode the call carries the chat's model; if that model is not loaded the estimate is used, never a load.

**One source.** The tab must show the request that is really sent. C2 splits `withLearningNotes` into `buildPromptParts()` (returns the labelled parts) plus the join, and the request builder uses the same function. A test proves the request is byte-identical before and after the split, so the cached prompt start does not change.

### Old section 5. Where it lives

#### Old section 5.1 Desktop
- New tab `context` in `SidePanelTab`, shown for every chat route (not only run chats). On a non-chat page it says "Open a chat to see what is in its prompt." Shortcut `panel-context`.
- The gauge stays by the message box (it is the glance). **Clicking it opens the side panel on the Context tab**; the popover goes (Q1). Its Compact button moves to the tab header.
- One shared component: `ContextView.svelte` (headline + rows) used by the tab and the phone drawer; the dial keeps reading the same store.

#### Old section 5.2 Phone and narrow windows
- Phones have no side panel. Tapping the gauge opens the existing drawer with `ContextView`; a row's screen replaces the drawer content with a back arrow. Going to another page (Memory, Connectors) closes the drawer.
- Narrow desktop: the panel's minimum is 320 px; numbers are right-aligned in a fixed column, names truncate, nothing scrolls sideways.

#### Old section 5.3 Colours and shapes (AGENTS.md: no amber, colour AND shape)
- Part colours: Margin's own chart tokens, the same colour in the bar and the row square. The square also carries the part's name, so colour is never the only cue.
- Status line under the bar, with `StatusDot` shapes and words: green dot "Room left" below 70%; hollow grey ring "Will compact before your next message" from 70%; red dot "Old tool results are being dropped" from 85% (the request is being cut, which loses data). The gauge dial uses the same three levels and drops `fg-warning`/`fill-warning` (amber), fixing the existing breach.

### Old section 6. Privacy

- The tab shows only what the model of THIS chat receives, plus names, paths and counts. Never another chat's notes, another workspace's notes, or anything the request does not carry.
- Content previews are not shown for tool results of private tools or for connector lines (they can name accounts): only name and token count. The chat already shows the person those results; the tab adds no new view of them.
- No secrets: env values, keys and tokens are never in the request, and the tab reads nothing outside the request and the notes it already loads.
- Section texts go only to the local model server (`/tokenize`), which receives the same text in the request anyway. Logs record counts only, never text.

### Old section 7. Slices

| Slice | What | Files | Tests (RED first) | Size |
|---|---|---|---|---|
| C0 | this plan | `docs/plans/context-panel.md` | none | done |
| C1 | **Store: parts.** `/api/memory` adds `parts: [{scope, file, path, start, end, budgetChars, cut}]` (offsets into `text`, so nothing is sent twice); `/api/workspace` adds `branch` (read `.git/HEAD`, no git process) and its own parts. No new route: `GET /api/context` is not needed because the UI already builds the request. | `STORE/memory.py`, `STORE/workspace.py`, `STORE/server.py`, `store/tests/` | parts cover `text` exactly, in order; a cut file says `cut`; a run chat lists job and parent parts; no part of another chat ever appears; detached HEAD and no `.git` give `branch: null` | S |
| C2 | **UI: counting core + the tab.** `buildPromptParts()` (shared with the real request), `services/token-count.ts` (`/tokenize`, `/apply-template`, cache, estimate fallback), `ContextView`, Context tab, gauge click opens it, drawer on phone, Messages / Tools / System prompt / Folder screens, amber removed | `services/chat.service.ts`, new `utils/prompt-parts.ts`, `services/token-count.ts`, `side-panel/context/*`, `stores/side-panel.svelte.ts`, gauge files | request byte-identical before/after the split; parts add up to the tokenized whole; fallback marks every row "about"; nothing counted while streaming; e2e `desktop/test/context-panel.mjs` on the real app at 1440 and 390: gauge click opens the tab, rows sum to the headline, a row opens its screen and back, no horizontal overflow, no amber | M |
| C3 | **Memory rows**, after #109 merges (memory-v2 slice 5, the Memory page, is built): per-file rows, summary-frame screen, read budget "N of 2 / N of 1" and nodes opened (expose `MemoryBudget` as reactive state per chat), links into the Memory page; after W3, three scopes | `stores/agentic/*`, `utils/memory-budget.ts`, `side-panel/context/MemoryScreen.svelte` | budget counter updates after a node read; a file row opens the Memory page on that file; e2e at 1440 and 390 for that flow | S-M |
| C4 | **Compaction record + "next to drop".** Compaction node stores `contextBefore` and `contextAfter` (UI fields beside `kept`); dry run of `fitToContext` / compaction selection to name what goes next | `types/database.d.ts`, `stores/chat/index.svelte.ts`, `utils/context-fit.ts` (export a pure preview) | preview names exactly what the real trim then removes (same inputs); old nodes without the fields show "before/after not recorded" | S |
| C5 | **Diagram**: new page "Context panel" in `docs/diagrams/runtime.fig` (what feeds each row), export `docs/images/context-01-panel.png` and `.svg` | `docs/diagrams/`, `docs/images/` | read the PNG at full size | S |

Order: C1 and C2 can run in parallel (one builder each). C3 waits for #109 and slice 5. C4 any time after C2. (C3 and C4 shipped together; the e2e is `desktop/test/context-panel.mjs`.)

### Old section 8. Risks

| Risk | Likelihood | Effect | Mitigation |
|---|---|---|---|
| Tab and real request drift apart | medium | wrong numbers, lost trust | one builder (`buildPromptParts`), byte-identity test |
| Refactor changes the prompt start | low | every chat re-reads its whole prompt | byte-identity test on real-shaped chats, run chats, compacted chats |
| `/apply-template` does not take `tools` | medium | tool count is an estimate | label "about"; note the llama.cpp version needed |
| `/tokenize` slows a streaming reply | low | visible lag | never during a stream; measured in C2 |
| Parts never add up exactly (template) | certain | confusion | the "Formatting" row is the honest remainder |
| Memory page (slice 5) is late | built | C3 links go to `/memory/chat/[id]` and its note pages | none left |

### Old section 9. Stale copies to update (each slice, same PR)

`SidePanel.svelte` and `side-panel.svelte.ts` header comments (tab list), `use-context-gauge.svelte.ts` header, `docs/UI-CHANGES.md` (gauge section), `AGENTS.md` if it lists the side-panel tabs, `memory-v2.md` §10 and `workspaces.md` §7 (link to the tab), README feature list. Grep for "Files, Browser, Tasks", "ContextGaugePanel", "fill-warning".


**Maintainer answers (2026-12-09).** Q1: clicking the gauge opens the Context tab and the popover goes. Q2: a PICKER (60/70/80%, Off) in the panel, not a plain line; it must write the same setting the existing compaction setting uses (one source of truth, no second copy). Q3: show the branch (recommendation accepted). Q4: tool list exact when the server supports it, "about" otherwise. Q5: names and sizes only (recommendation accepted). Q6: ship the panel now with one "Memory" total row; per-file memory rows after slice 5.

### Old section 10. Open questions for the maintainer

1. **Should the gauge popover go away, with a click opening the Context tab instead?** Recommended: yes, one place to look. Cheaper default: keep the popover and add an "Open details" link in it.
2. **Should the "compacts at 70%" line be a picker (60/70/80%, Off) like Claude's?** Recommended: a plain line now, picker later. Cheaper default: a plain line that links to the Settings switch that exists.
3. **Show the git branch in Environment?** Recommended: yes, read from `.git/HEAD` (cheap, no git process). Cheaper default: folder path only.
4. **Count tools exactly with `/apply-template`, or is an "about" number enough?** Recommended: exact when the server supports it, "about" otherwise. Cheaper default: "about" always.
5. **Should the tab show text previews (first line of each note or message), or only names and sizes?** Recommended: names and sizes only; the text is one tap away on its own page. Cheaper default: same.
6. **Do the memory rows wait for the Memory page (slice 5, now built), or ship earlier opening files in the Files viewer?** Recommended: ship C2 now, add memory rows (C3) after slice 5. Cheaper default: memory as one row with a total, no per-file screen, until slice 5.
