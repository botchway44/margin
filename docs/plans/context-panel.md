# Plan: a Context tab that shows what is in the prompt (C-175)

**Status: built, except five detail screens.** C1 to C5 are merged, plus the Pins row (C-205) and the auto-compact picker. See [UI-CHANGES](../UI-CHANGES.md#the-context-tab-a-view-of-the-side-panels-tab-strip). **Not built:** screens for Messages, Tools, System prompt, Folder description and Summary of earlier (3.2); their rows show a size and do not open. Old wireframe, risks and stale-copy list: [context panel history](../history/context-panel-history.md). Written 2026-12-09.

Maintainer request (2026-12-09): "can we build something that can let me see whats in the context like this [Claude desktop's Context panel] ... i know llama has one already but i want us to extend and add more of the details. like what is using from the memory tree or memory everything you think useful i can get".

## 1. In one paragraph

A **Context** tab in the side panel for every chat: one stacked bar ("26% used, 8.4K of 32K"), where the chat compacts by itself, then one row per prompt part (colour square, name, tokens, percent). A row with more inside opens a small screen with a back arrow. Counts come from the model server's tokenizer (`/tokenize`); a guess is marked "about". Computed when the tab opens and after each reply, never while streaming. The gauge by the message box stays and opens this tab.

## 2. What it builds on

- The UI builds the request, not the store. `promptNoteParts` (`utils/prompt-parts.ts`) is shared by the tab and `withLearningNotes`, so the tab shows what is sent. `fitToContext` stubs old tool results above 85% of the window.
- The old gauge gave one total with no parts, and an amber 80% warning (breaks the no-amber rule; gone).
- The tool list is frozen per chat and rendered by the chat template, so its text is not in our messages.
- `GET /api/memory` and `GET /api/workspace` also return `parts`; workspace returns git `branch`.
- No rows for skills, custom agents or deferred tools: Margin has none (no stubs).

## 3. What is in the tab

### 3.1 First screen (labels with one short line)

Headline bar (the NEXT message's prompt by part, out of `n_ctx`); **Compacts by itself at** (picker 60/70/80%/Off writing `compactionAuto`, `compactionAutoAt`); Environment (folder, branch, instruction file names); System prompt; Memory notes (me, project, this chat, job notes; opens 3.2); Folder description; Pins ("N of 30", folds open in place with Edit, Remove, Undo, C-205); Connected accounts; Tools (N); Summary of earlier (after a compaction); Messages (after `fitToContext`); Formatting (template tokens, the honest remainder); Room for the answer (15% above the 85% cap); Free space; Next to drop (oldest messages and biggest tool results by name and size); and a caption "Last compacted" (when, tokens before and after from `contextBefore`/`contextAfter`).

### 3.2 Screens one tap away

Plain lists: label, one line, tokens. Nothing expands inline except the Pins fold.

- **Built, Memory:** a row per scope with size, "Notes read 1 of 2 this run. Exact-words lookups 0 of 1." and the stored parts opened. A file opens the Memory page.
- **Built, Next to drop:** "Oldest first" and "Biggest tool results".
- **Not built:** Messages, Tools, System prompt (Edit link to Settings), Folder description, Summary of earlier.

## 4. How each number is got

| Count | How | Exact? |
|---|---|---|
| Total | `n_ctx` from `/props` | exact |
| Used, after a reply | last `prompt_n + cache_n` | exact |
| Each text part | `POST /tokenize`, cached by text hash | exact |
| Tools, Formatting | `/apply-template` with and without `tools`, then `/tokenize` | exact if the template renders them, else "about" |
| Images | 1300 each (`TOKENS_PER_IMAGE`) | about |
| No model or `/tokenize` fails | 3.5 chars per token times `tokenScale()` | every row "about" |

After a reply the parts are scaled into the server's real number so the bar matches the gauge. **Cost:** counted only on open and once per reply, never on a timer; frozen parts once; messages keyed by id and length. In router mode the call carries the chat's model; if not loaded, the estimate is used and nothing is loaded.

## 5. Where it lives

- Desktop: tab `context` on every chat route (else "Open a chat to see what is in its prompt."), shortcut `panel-context` (Alt+Cmd+6). The gauge click opens it; the old popover is gone (Q1); Compact moves to the tab header. `ContextView.svelte` serves the tab and the phone drawer.
- Phone: tapping the gauge opens the drawer with the same view; a row's screen replaces the content with a back arrow. Narrow desktop: panel at least 320 px, numbers in a fixed right column, names truncate.
- Colours are Margin chart tokens, the name always present. Status uses `StatusDot` shapes and words: green "Room left"; hollow ring "Will compact before your next message" from the auto-compact point; red "Old tool results are being dropped" from 85%. The gauge dial uses the same three levels.

## 6. Privacy

Only what THIS chat's model receives, plus names, paths, counts. No text previews for private tool results or connector lines (Q5): name and token count only. Texts go only to the local model server. Logs hold counts only.

## 7. Slices

| Slice | What | State |
|---|---|---|
| C0 | This plan | done |
| C1 | Store: `parts` and `branch` (from `.git/HEAD`) | built |
| C2 | UI: `services/token-count.ts`, the tab, gauge click, drawer, amber removed | built (PR #113) |
| C3 | Memory rows and screen, read budget | built |
| C4 | Compaction record, "Next to drop" | built |
| C5 | Diagram `context-01-tab` in `docs/diagrams/runtime.fig` | built |

## 8. Risks that still matter

The tab and request could drift (one shared function prevents it). Parts never add up exactly; "Formatting" is the remainder. `/apply-template` may not take `tools` on some llama.cpp builds (then "about").

## 9. Maintainer answers (2026-12-09)

- **Q1:** gauge click opens the Context tab; popover goes.
- **Q2:** a PICKER (60/70/80%, Off) writing the same setting as the existing compaction setting: one source of truth.
- **Q3:** show the branch.
- **Q4:** tool list exact when supported, "about" otherwise.
- **Q5:** names and sizes only.
- **Q6:** ship with one "Memory" total row, per-file rows after the Memory page. Both built.
