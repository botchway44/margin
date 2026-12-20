# C-23 slices 3 to 6: the runner, swap-in, the Context row, measuring

Board line C-23 (issue 206). Design and decisions: `c23-background-presummary.md` (this file replaces its section 5 for slices 3 to 6). Built: slice 1 (pure rules, `utils/presummary.ts`, #569), slice 2 (store: `background` flag, real cancel, small model lane, #602). Paths under `ui/apps/chat/src/lib/`.

## Builder A: slices 3 and 4, runner, swap-in and the draft file (HIGH: changes chat history, adds a file route; Opus review)

**Slice 3, the runner (draft made, never used).** New `stores/chat/presummary.svelte.ts`. Off unless setting `presummaryEnabled` is true (default false; toggle comes in builder B).
- Trigger: `setChatLoading(convId, false)` and the end of an agent run call `presummary.poke(convId)`. After the quiet time (10 s, injected timer) it reads `activePath()` ONCE and feeds `shouldPrepare`: estimate, `compactionCut`, `assessDraft`, idle (not loading, no agent run, not compacting, slots idle), `retryBlocked`. Start 10 points under the auto point (decision 9).
- Small model free: the store's 409 `busy`; retry after the next quiet wait.
- Request building from `summarizeIntoNode` (starting notes, append rule, `requestFor`, `summaryInputLimit`, fit) moves into a shared helper so a draft is built exactly like a compaction (existing tests pass before and after). `services/summary.ts` gains `background: true`; 409 means no draft.
- One draft run in the app, queue of one (newest chat wins); a per-chat generation counter drops late answers.
- Abort the RUN (never a ready draft) at the top of `sendMessage`, `compactConversation`, `regenerateCompaction` (which also drops the draft), agent run start, chat switch, chat delete, app close. The store also cancels a draft when a foreground summary takes the lane. The chat model is never used (409 `not-local`).
- Failures: `not-local`/`no-small-model` stop drafts until writer or setting changes; `busy`/`cancelled` retry later, not counted; error, empty or cut-off text records `failedAtTokens` (no retry until 10% growth); memory: store 409 `memory-short` below the limit (decision 3; unreadable reading lets it run, decision 7), runner keeps the reason for the Context row. Each step logs `compaction.presummary_*`; nothing shows in the chat.

**Slice 4, swap-in.**
- First a pure refactor: the part of `summarizeIntoNode` after the summary text exists (node, episode files, ledger, manifest, notes, Claude merge, pre-encode) becomes `finishCompaction(...)`, tests green.
- Then `compactConversation`, after its cut, calls `presummary.take(convId, path, cut)`, which removes the draft before any `await` (two compactions cannot both use it) and runs `assessDraft`. If `usable`: node gets `appendNotes(earlier, draft.summary)`, `kept` counts every message from the draft's cut on, `preparedEarlier: true`, then `finishCompaction`. Otherwise today's path.
- Correctness (each tested): summary covers exactly `coveredIds`; every later message reaches the next request as written; never fewer kept than set; a draft used once; notes hash rechecked at swap; pins, tree, episodes, notes written only by `finishCompaction`.
- A send arriving WHILE a draft runs at the point aborts it and runs today's compaction (known limit, counted in the log).
- Tests: unit with fake timers and stub writer (trigger, quiet wait, abort per entry point, stale answer, busy, 409, failure growth, too-old draft, used draft); one client test on the throwaway store with a slow fake small model (cross 60%, draft appears, Send swaps in with zero summary calls at send time).

**Saving the draft to a file (owner answer 3; HIGH, in the Opus review).** A finished draft survives restart.
- `presummary.json` in the chat's folder (`ChatDirs.chat(conv)`, in `OWN_NAMES`, id via `check_id`; never a request path). `GET`/`PUT`/`DELETE /api/conversations/<id>/presummary` need `x-margin-ui`.
- Format `{version: 1, draft, sha256}` (hash over the draft JSON); no chat text outside the draft's summary. Cap 256 KB: bigger `PUT` gets 413; a bigger file on load is deleted.
- Write: temp file in the same folder (`O_CREAT|O_EXCL`, 0600), fsync, `os.replace`, fsync folder (as `approval.py`). Leftover temp files deleted on load. A damaged file, wrong version, wrong `convId` or hash mismatch is deleted and logged, never an error.
- The store checks only shape, size, hash. The page then runs `draftIsValid` against `activePath()` (same base node, recipe and notes; `coveredIds` a prefix; text hash equal); failures drop and `DELETE`. A file draft is used only via `take`.
- Cleanup: `take` sends `DELETE` before the node is written (a crash loses one summary, never uses one twice). Manual Compact, `regenerateCompaction` and a replacing draft delete or overwrite; chat delete removes it.
- Tests (store, throwaway folder): round trip; `../` id refused; 413; mode 0600; crash between temp write and rename keeps the old file and cleans the temp; damaged/wrong version/hash each deleted quietly; chat delete removes it; no token gives 403. Page unit: edit to a covered message drops and deletes; swap-in deletes the file before the node; restart then Send swaps the file draft in.

## Builder B: slices 5 and 6, the Context row and measuring (NORMAL, after A merges)

**Slice 5.** Autosaved toggle "Prepare the summary in the background" under auto-compact. One row in `ContextView.svelte` (derived in `context-panel.svelte.ts`): "Summary: preparing" (pulsing grey), "Summary: ready, 14:02" (green dot), "Summary: not prepared, memory is low", or none. `ChatMessageCompaction` shows "Prepared earlier". One real-Electron e2e `desktop/test/presummary-row.mjs` (throwaway store, scripted model, slow fake small model) at 1440/1024/768/390 asserting `data-state` preparing then ready then the node's `data-prepared`, no overflow, 44 px targets on touch widths.

**Slice 6, measuring.** `desktop/test/presummary-wait.mjs` with stubs (scripted chat model, small model taking 8 s): a seeded chat just under the auto point, one Send crosses it; the number is that Send's first-word wait from `utils/wait-probe.ts` (`model-first-word.log`). Before (Off) is the positive control, at least 8 s; after (On, draft ready) under 2 s. Numbers go in the PR and `docs/PERFORMANCE.md`. Night eval (only when the owner says): real small-model draft time, free memory with both models, how often agent runs leave the draft too old; these set the memory limit and whether the default turns On (decision 4).

## Open questions for the owner

## Owner answers (2026-12-14)

1. A Send at the point while a draft runs stops the draft; compaction runs as today.
2. Low memory: the store refuses with 409 `memory-short` (builder A); the Context row shows "not prepared, memory is low".
3. The draft is also saved to a file so it survives restart (HIGH, above).
4. The toggle ships with builder B and the Context row.
