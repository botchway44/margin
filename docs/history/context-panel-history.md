# Context tab: history

The plan is [docs/plans/context-panel.md](../plans/context-panel.md). This page keeps the pre-C-283 plan, shortened: the wireframe, per-row data table, screens, slice table with files and tests, and stale-copy list were cut (the code has them).

Read it as a log. Where it disagrees with the code, the code and the plan win. Known differences:
- The Context tab has the auto-compact PICKER (maintainer answer Q2). Old open question 2 recommends a plain line; the maintainer chose the picker.
- The diagram is `docs/images/context-01-tab.png` and `.svg` (old slice C5 says `context-01-panel`).
- The shared function is `promptNoteParts` and `joinNoteParts` in `utils/prompt-parts.ts`, not `buildPromptParts()`.
- The screens for Messages, Tools, System prompt, Folder description and Summary of earlier were planned and are not built.
- Old section 7, C3: the Memory page (slice 5) is built.

Written 2026-12-09.

Maintainer request (2026-12-09): "can we build something that can let me see whats in the context like this [Claude desktop's side panel 'Context': a stacked colour bar '26% used 103.1K / 400K', 'Auto-compact at' picker, rows with colour square, name, tokens, percent (Messages, MCP tools, System tools, System prompt, ..., Free space), and an Environment block: folder, branch, Instructions, Memory] so on the side bar like this too if it makes sense. i know llama has one already but i want us to extend and add more of the details. like what is using from the memory tree or memory everything you think useful i can get".

**Build status.** C1 and C2 built (PR #113). C3 (Memory screen: scope rows, files, read budget, nodes opened) and C4 ("Last compacted" with before and after tokens, "Next to drop") built (`feat/context-c3`). The Pins row is built (pins P2 and P5; it folds open in place (C-205): active pins with Edit and Remove (Undo about 10 s) and "Open all pins"). Not built: the screens for Messages, Tools, System prompt, Folder description and Summary of earlier (3.2). Formatting follows section 4.

### Old section 1. In one paragraph

A new **Context** tab in the side panel, for every chat. A stacked bar ("26% used, 8.4K of 32K") and where the chat compacts by itself; then one row per part of the prompt (system prompt, notes, tools, messages), each a colour square, name, tokens and percent. A row with more inside opens its own small screen with a back arrow; an item with its own page elsewhere goes there. Counts come from the model server's real tokenizer (`/tokenize`); guesses are marked "about". Computed when the tab opens and after each reply, never while a reply streams. The gauge by the message box stays; clicking it opens this tab.

### Old section 2. What exists today (read from the code)

- **Gauge** (`ChatFormContextGauge/*`, `use-context-gauge.svelte.ts`, `context-stats.svelte.ts`): ONE total, last reply's `prompt_n + cache_n` over `n_ctx` from `/props`. Exact, but no parts. Has the Compact button.
- **Gauge colours:** the 80% warning uses `fg-warning`/`fill-warning`, which are amber. **This breaks the no-amber rule** (AGENTS.md); fixed in C2 (5.3).
- **Side panel:** tabs Files, Browser, Tasks, Logs (Runs only in a run chat); not on phones. Files already has the "row opens a screen with a back arrow" pattern.
- **Prompt assembly:** **the UI builds the request, not the store** (`chat.service.ts` `withLearningNotes`): system message (default principles or the person's own), learning notes, folder description, connected sources, pins (`heldPinsBlock`), job connectors; then `fitToContext` stubs old tool results above 85% of the window.
- **Tools** are frozen per chat and sent as the request's `tools`; the chat template renders them, so their text is not in our messages.
- **Notes loader** `GET /api/memory?conv=&window=` returns joined text only, though `load_memory` knows each file and its budget (12% of the window, 1/3 me/, 2/3 chat). **Folder description** `GET /api/workspace` is joined text too.
- **Compaction constants:** auto at 70%, request cap 85%, frame cap 2.5K, kept steps 5 / 3K tokens. No "tokens before / after" is kept on the node.
- **Summary tree** (PR #109) gives the manifest and the per-run read budget (2 notes, 1 exact-words lookup), private to the run then. Memory rows depend on W3 (`workspaces.md`).
- **Token estimate** was 3.5 chars per token x `tokenScale()`, images 1000 each; no code called `/tokenize`.

Skills, custom agents and deferred tools have no Margin counterpart, so no row (no stubs).

### Old section 3. What is in the tab

Rule 22 / KI-78: the first screen is labels with one short line each; everything else is one tap away.

#### Old section 3.1 First screen

Header with Compact now; the stacked bar and "N% used, X of Y"; "Compacts by itself at 70% (22.9K)" (or "Auto-compact off"); **Environment** (Folder with git branch, Instructions: the AGENTS/CLAUDE/README names); **In the prompt**: System prompt, Memory notes, Folder description, Pins (N of 30), Connected accounts, Tools (N), Summary of earlier (only after a compaction), Messages, Formatting (real size minus the parts, so parts add up honestly), Room for the answer (15% above the 85% cap), Free space; then "Next to drop" (what `fitToContext` would stub next) and "Last compacted" (when, before to after, steps kept).

New data needed: the git branch (store reads `.git/HEAD`, C1), per-file parts from `/api/memory` and `/api/workspace` (C1), `contextBefore`/`contextAfter` on the compaction node (C4). The rest the UI already knows.

#### Old section 3.2 Screens one tap away (in the tab, back arrow at top)

Plain lists of label, one line, tokens. A row with its own page elsewhere goes there (feedback "no inline expanding").

- **Messages:** Your messages, Answers, Tool results, then the 10 biggest tool results (tap scrolls the chat to it; stubbed ones say "removed to fit").
- **Tools (31):** grouped by source (Built in, Margin store, Custom, each MCP server) with tokens and a private-output mark (words and lock shape). A server opens its Connectors page.
- **System prompt:** default or yours, size, "Edit" to Settings.
- **Memory notes:** rows per scope then per file; a cut file says "cut to fit, full copy kept"; after #109 "notes read 1 of 2, exact-words lookups 0 of 1" and the nodes opened. A file opens the Memory page (slice 5), a node opens `/memory/chat/<id>/node/<nid>`.
- **Summary of earlier**, **Folder description** (a file opens in the Files viewer) and **Last compacted** (when, before to after, steps kept, tool lines in the ledger, "Open the summary").

### Old section 4. How each number is got, and how exact it is

- Total = `n_ctx` from `/props`; used after a reply = last `prompt_n + cache_n` (exact for that request).
- Each text part: `POST /tokenize` on the model server, one call per part, cached by text hash. Exact.
- Tools: `/apply-template` with and without `tools`, tokenize both, difference (C2 checks this build accepts `tools`); else tokenize the JSON and label "about".
- Formatting: tokenized whole request minus the parts. Images: 1300 each (`TOKENS_PER_IMAGE`, measured about 1,280 per megapixel), "about".
- Model not loaded or `/tokenize` fails: 3.5 chars per token x `tokenScale()`, every row "about" with "Rough counts: the model is not loaded".
- Before the first reply "used" is the would-be request; after a reply the headline uses the server's real number and the parts are scaled into it, so the bar never disagrees with the gauge.

**Cost.** Computed only when the tab opens and once after each reply finishes, never while streaming or on a timer. Frozen parts (system message, tools) are counted once per chat, each message once (id and length), so a reply costs a few ms. `/tokenize` takes no generation slot; C2 measures it on a 100K-token chat with a streaming reply and must show no visible delay. In router mode the call carries the chat's model; if not loaded the estimate is used, never a load.

**One source.** The tab must show the request really sent. C2 splits `withLearningNotes` into the labelled parts plus the join, used by the request builder too. A test proves the request is byte-identical before and after, so the cached prompt start does not change.

### Old section 5. Where it lives

#### Old section 5.1 Desktop
New tab `context` for every chat route (shortcut `panel-context`); on a non-chat page "Open a chat to see what is in its prompt." The gauge stays by the message box and **clicking it opens the Context tab**; the popover goes (Q1) and Compact moves to the tab header. One shared `ContextView.svelte` for the tab and the phone drawer.

#### Old section 5.2 Phone and narrow windows
No side panel on phones: tapping the gauge opens the existing drawer with `ContextView`; a row's screen replaces its content with a back arrow; going to another page closes it. Panel minimum 320 px, numbers right-aligned, names truncate, no sideways scroll.

#### Old section 5.3 Colours and shapes (AGENTS.md: no amber, colour AND shape)
Part colours are Margin's chart tokens, with the name beside the square. Status line with `StatusDot` shapes and words: green dot "Room left" below 70%; hollow grey ring "Will compact before your next message" from 70%; red dot "Old tool results are being dropped" from 85% (data is lost). The gauge dial uses the same levels and drops the amber tokens.

### Old section 6. Privacy

- Only what the model of THIS chat receives, plus names, paths and counts; never another chat's or workspace's notes.
- No content previews for private tools' results or connector lines (they can name accounts): name and token count only.
- No secrets: the tab reads nothing outside the request and the notes it already loads.
- Text goes only to the local model server (`/tokenize`), which gets the same text anyway. Logs record counts only.

### Old section 7. Slices

- **C0** this plan (done).
- **C1** Store: `/api/memory` adds `parts` (scope, file, offsets into `text`, budget, `cut`); `/api/workspace` adds `branch` (from `.git/HEAD`, no git process; detached HEAD or no `.git` gives null) and its parts. No `GET /api/context`: the UI already builds the request. Size S.
- **C2** UI counting core and the tab: shared prompt parts, `services/token-count.ts`, `ContextView`, tab, gauge click, phone drawer, Messages/Tools/System prompt/Folder screens, amber removed. Request byte-identical, parts add to the tokenized whole, fallback marks "about", nothing counted while streaming; e2e `desktop/test/context-panel.mjs` at 1440 and 390. Size M.
- **C3** Memory rows after #109 (per-file rows, summary-frame screen, read budget and nodes opened, links into the Memory page; three scopes after W3). Size S-M.
- **C4** Compaction record (`contextBefore`/`contextAfter` on the node) and "next to drop" via a pure preview of `fitToContext`, which must name exactly what the real trim then removes. Old nodes without the fields show "before/after not recorded". Size S.
- **C5** Diagram page "Context panel" in `docs/diagrams/runtime.fig`, exported as `docs/images/context-01-panel.png` and `.svg`.

Order: C1 and C2 in parallel; C3 waits for #109 and slice 5; C4 after C2. (C3 and C4 shipped together.)

### Old section 8. Risks

- Tab and request drift apart: one builder function plus the byte-identity test.
- The refactor changes the prompt start (every chat re-reads its prompt): byte-identity test on real-shaped, run and compacted chats.
- `/apply-template` does not take `tools`: label "about", note the llama.cpp version needed.
- `/tokenize` slows a streaming reply: never during a stream; measured in C2.
- Parts never add up exactly (template): the Formatting row is the honest remainder.
- Memory page (slice 5) late: built.

### Old section 9. Stale copies to update (each slice, same PR)

Header comments in `SidePanel.svelte`, `side-panel.svelte.ts` and `use-context-gauge.svelte.ts`, `docs/UI-CHANGES.md`, `AGENTS.md` if it lists the tabs, `memory-v2.md` §10, `workspaces.md` §7, the README feature list.

**Maintainer answers (2026-12-09).** Q1: clicking the gauge opens the Context tab and the popover goes. Q2: a PICKER (60/70/80%, Off) in the panel, not a plain line; it must write the same setting the existing compaction setting uses (one source of truth). Q3: show the branch. Q4: tool list exact when the server supports it, "about" otherwise. Q5: names and sizes only. Q6: ship the panel now with one "Memory" total row; per-file memory rows after slice 5.

### Old section 10. Open questions for the maintainer

1. Should the gauge popover go away? Recommended yes; cheaper: keep it with an "Open details" link.
2. Should "compacts at 70%" be a picker? Recommended: plain line now, picker later.
3. Show the git branch? Recommended yes (`.git/HEAD`); cheaper: path only.
4. Count tools exactly via `/apply-template`? Recommended: exact when supported, else "about".
5. Text previews? Recommended: names and sizes only.
6. Memory rows wait for the Memory page? Recommended: ship C2 now, C3 after slice 5.
