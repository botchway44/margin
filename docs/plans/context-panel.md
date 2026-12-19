# Plan: a Context tab that shows what is in the prompt (C-175)

**Status: built, except five detail screens.** C1 to C5 are merged, and so are the Pins row (C-205) and the auto-compact picker. What the person sees is in [UI-CHANGES](../UI-CHANGES.md#the-context-tab).

**Not built:** the screens for Messages, Tools, System prompt, Folder description and Summary of earlier (3.2). Their rows show a size and do not open.

The old wireframe, slice table, risks, open questions and stale-copy list are in [context panel history](../history/context-panel-history.md). Written 2026-12-09.

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`.

Maintainer request (2026-12-09), verbatim, with his bracketed note about the picture he pasted:

> "can we build something that can let me see whats in the context like this [Claude desktop's side panel 'Context': a stacked colour bar '26% used 103.1K / 400K', 'Auto-compact at Auto (400K)' picker, then rows with colour square, name, tokens, percent: Messages, MCP tools, System tools, System prompt, Skills, MCP server instructions, Custom agents, Autocompact buffer, Free space, deferred tools, expandable lists (MCP tools 32, etc.), 'Compacted Nov 29'; also above it an Environment block: folder, branch, Instructions, Memory] so on the side bar like this too if it makes sense. i know llama has one already but i want us to extend and add more of the details. like what is using from the memory tree or memory everything you think useful i can get".

## 1. In one paragraph

A **Context** tab in the side panel, for every chat. At the top is one stacked bar ("26% used, 8.4K of 32K") and where the chat compacts by itself. Under it is one row per part of the prompt: a colour square, a name, tokens and percent. A row with more inside opens a small screen with a back arrow.

Counts come from the model server's real tokenizer (`/tokenize`). A guess is marked "about". The tab is computed when it opens and after each reply, never while a reply streams. The gauge by the message box stays, and clicking it opens this tab.

## 2. What it builds on

- **The UI builds the request, not the store.** The system message is the default principles (or the person's own), learning notes, folder description, connected sources, pins and job connectors. `UI/services/chat.service.ts` `withLearningNotes` joins them, and `fitToContext` (`UI/utils/context-fit.ts`) stubs old tool results above 85% of the window.
- The tab and the request share one function, `promptNoteParts` in `UI/utils/prompt-parts.ts` (joined by `joinNoteParts`), so the tab shows what is sent.
- The old gauge gave ONE total (last reply's `prompt_n + cache_n` over `n_ctx` from `/props`) with no parts. Its 80% warning was amber, which breaks the no-amber rule. That level is gone.
- The tool list is frozen per chat and sent as `tools`. The chat template renders it, so its text is not in our messages.
- Notes and folder text come from `GET /api/memory` and `GET /api/workspace`. They now also return `parts`, and the workspace returns the git `branch`.
- Skills, custom agents and deferred tools exist in Claude's panel but not in Margin, so there are no rows for them (no stubs).

## 3. What is in the tab

The first screen is a list of labels with one short line each. Everything else is one tap away.

### 3.1 First screen

| Row | What it is | Why it helps |
|---|---|---|
| Headline bar | The prompt the NEXT message would send, by part, out of `n_ctx` | See at once what takes the room |
| Compacts by itself at | A picker: 60%, 70%, 80% or Off (maintainer answer Q2). It writes the same setting as Settings, Summaries (`compactionAuto`, `compactionAutoAt`) | Know when the chat will be summarised |
| Environment | Opened folder, git branch, and the AGENTS/CLAUDE/README names that went into the description | Which folder and house rules the model got |
| System prompt | The default principles or the person's own | A big own prompt is a hidden cost |
| Memory notes | Me, project, this chat, and job notes in a run chat. Opens a screen (3.2) | What the model knows about you and this chat |
| Folder description | Map, instruction files, working notes | Often the biggest surprise |
| Pins | The pins block ("N of 30"). Folds open in place (C-205) with Edit, Remove and Undo | Shows pins really go in |
| Connected accounts | The connected-sources and job-connector lines | Shows what connector notes cost |
| Tools (N) | The chat's frozen tool list | A fixed cost on every message |
| Summary of earlier | Only after a compaction: summary, ledger tail, manifest | What replaced the old messages |
| Messages | User, assistant and tool results actually sent, after `fitToContext` | The part that grows |
| Formatting | The chat template's own tokens | Makes the parts add up to the real total |
| Room for the answer | 15% above the 85% request cap | Why "free" is not all usable |
| Free space | The rest | |
| Next to drop | What the next compaction would fold: oldest messages and biggest tool results, by name and size | No surprise when old results vanish |
| Last compacted | One caption line under the rows, not a screen: when, and tokens before and after, recorded on the compaction node (`contextBefore`, `contextAfter`). An older node shows only its time | What happened to my chat |

### 3.2 Screens one tap away (a back arrow at the top)

Each is a plain list: label, one short line, tokens. A row with its own page elsewhere goes there. Nothing expands inline, except the Pins fold that the maintainer asked for in C-205.

- **Built, Memory:** one row per scope with its size, then "Notes read 1 of 2 this run. Exact-words lookups 0 of 1." and the stored parts the model opened. Names and sizes only. A file opens the Memory page.
- **Built, Next to drop:** "Oldest first" and "Biggest tool results", by name, when and size. ("Last compacted" is only the caption line in 3.1, not a screen.)
- **Not built:** Messages (the biggest tool results; tapping one scrolls the chat to it), Tools (grouped by source, a lock for private output, a server opens its Connectors page), System prompt (an Edit link to Settings), Folder description (each file opens in the Files viewer) and Summary of earlier.

## 4. How each number is got

| Count | How | Exact? |
|---|---|---|
| Total | `n_ctx` from `/props` | exact |
| Used, after a reply | The last reply's `prompt_n + cache_n` | exact for that request |
| Each text part | `POST /tokenize {content}`, one call per part, cached by a hash of the text | exact |
| Tools and Formatting | `/apply-template` with and without `tools`, then `/tokenize` | exact if the template can render them, else "about" |
| Images | 1300 each (`TOKENS_PER_IMAGE`, about 1,280 per megapixel) | "about" |
| Model not loaded, or `/tokenize` fails | 3.5 characters per token times `tokenScale()` | every row says "about", with "Rough counts: the model is not loaded" |

Before the first reply, "used" is the would-be request from the parts. After a reply, the headline uses the server's real number and the parts are scaled into it, so the bar never disagrees with the gauge. The total is the NEXT request, so it can differ slightly from the dial.

**Cost.** Counted only when the tab opens and once after each reply, never while streaming and never on a timer. Parts frozen for a chat are counted once. Each message is counted once, keyed by id and length. In router mode the call carries the chat's model. If that model is not loaded, the estimate is used and nothing is loaded.

## 5. Where it lives

### 5.1 Desktop

- The tab `context` is shown for every chat route. On any other page it says "Open a chat to see what is in its prompt." The shortcut is `panel-context` (Alt+Cmd+6).
- Clicking the gauge opens the side panel on this tab, and the old popover is gone (maintainer answer Q1). Compact moves to the tab header.
- `ContextView.svelte` (in `UI/components/app/context/`) is the one component, used by the tab and the phone drawer.

### 5.2 Phone and narrow windows

A phone has no side panel. Tapping the gauge opens the drawer with the same `ContextView`, and a row's screen replaces the drawer content with a back arrow. On a narrow desktop the panel is at least 320 px wide: numbers sit in a fixed right column, names truncate, and nothing scrolls sideways.

### 5.3 Colours and shapes

- Part colours are Margin's own chart tokens, the same in the bar and the row square. The row carries the name too, so colour is never the only cue.
- The status line uses `StatusDot` shapes and words. A green dot says "Room left" below the auto-compact point. A hollow ring says "Will compact before your next message" from there. A red dot says "Old tool results are being dropped" from 85%, because then data is lost. The gauge dial uses the same three levels.

## 6. Privacy

- The tab shows only what the model of THIS chat receives, plus names, paths and counts. Never another chat's or workspace's notes.
- No text previews for tool results of private tools or for connector lines (they can name accounts): only name and token count (maintainer answer Q5).
- Section texts go only to the local model server (`/tokenize`), which gets the same text in the request anyway. Logs hold counts only.

## 7. Slices

| Slice | What | State |
|---|---|---|
| C0 | This plan | done |
| C1 | Store: `parts` on `/api/memory` and `/api/workspace`, and `branch` (read from `.git/HEAD`, no git process). No new route | built |
| C2 | UI: counting core (`services/token-count.ts`), the tab, the gauge click, the drawer, amber removed | built (PR #113) |
| C3 | Memory rows and screen, read budget "N of 2 / N of 1" | built |
| C4 | Compaction record and "Next to drop" | built |
| C5 | Diagram `context-01-tab` in `docs/diagrams/runtime.fig`, shown in [UI-CHANGES](../UI-CHANGES.md#the-context-tab) | built |

The tests are `store/tests/workspace/test_context_parts.py`, `ui/apps/chat/tests/unit/context-*.test.ts`, `prompt-parts.test.ts`, `desktop/test/context-panel.mjs` and `context-pins.mjs`. The slice file lists and RED tests are in the history page.

## 8. Risks that still matter

- **The tab and the request drift apart.** One shared function builds both (`promptNoteParts`).
- **The parts never add up exactly** because of the chat template. The "Formatting" row is the honest remainder.
- **`/apply-template` may not take `tools`** on some llama.cpp builds. The tool count then says "about".

## 9. Maintainer answers (2026-12-09)

- **Q1:** clicking the gauge opens the Context tab, and the popover goes.
- **Q2:** a PICKER (60/70/80%, Off) in the panel, not a plain line. It must write the same setting as the existing compaction setting: one source of truth, no second copy.
- **Q3:** show the branch.
- **Q4:** tool list exact when the server supports it, "about" otherwise.
- **Q5:** names and sizes only.
- **Q6:** ship the panel now with one "Memory" total row, and per-file memory rows after slice 5 (the Memory page). Both are built.
