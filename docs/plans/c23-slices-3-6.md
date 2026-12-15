# C-23 slices 3 to 6: the runner, swap-in, the Context row, measuring

Board line C-23 (issue 206). Design and decisions: `c23-background-presummary.md` (this file replaces its section 5 for slices 3 to 6). Built: slice 1 (pure rules, `utils/presummary.ts`, #569), slice 2 (store: `background` flag, real cancel, the small model lane, #602). Line numbers are from `main` on 2026-12-14 (paths under `ui/apps/chat/src/lib/`).

## Builder A: slices 3 and 4, runner, swap-in and the draft file (HIGH: changes chat history and adds a file route; Opus review)

**Slice 3, the runner (draft made, never used).** New `stores/chat/presummary.svelte.ts`. Off unless the new setting key `presummaryEnabled` is true (default false; the toggle on screen comes in builder B).
- Trigger: `setChatLoading(convId, false)` (`stores/chat/index.svelte.ts:1071`) and the end of an agent run call `presummary.poke(convId)`. The runner waits the quiet time (10 s, an injected timer), then reads `activePath()` ONCE and feeds `shouldPrepare` (`utils/presummary.ts:114`): the estimate, `compactionCut`, `assessDraft`, idle (not loading, no agent run, not compacting, slots idle via `chat.service.ts:215`), `retryBlocked`. Start point: 10 points under the auto point (60% at the default 70%, decision 9).
- Small model free: no new route. The store's 409 `busy` is the answer; the runner tries again after the next quiet wait.
- Request: the request-building part of `summarizeIntoNode` (`index.svelte.ts:2106-2140`: starting notes, append rule, `requestFor`, `summaryInputLimit`, fit) moves into a shared helper file, so the draft is built exactly like a real compaction. Existing compaction tests pass before and after this move. `services/summary.ts:28` gains `background: true`; a 409 means "no draft".
- One draft run in the whole app, a queue of one (newest chat wins). A generation counter per chat drops an answer that comes back after an abort or a chat switch.
- Abort the RUN (never a ready draft) at the top of `sendMessage` (906), `compactConversation` (360), `regenerateCompaction` (771; it also drops the draft), an agent run start, a chat switch, chat delete and app close. The store also cancels a draft when a foreground summary takes the lane, so the chat never waits behind it. The chat model is never used for a draft (409 `not-local`).
- Failures: `not-local` or `no-small-model` stop drafts until the writer or setting changes. `busy` and `cancelled` are retried later and are not counted as failures. An error, empty text or cut-off text records `failedAtTokens` (no retry until 10% growth). Memory: the store refuses a draft with 409 `memory-short` when free memory is below the limit (decision 3; a reading that fails lets it run, decision 7), and the runner keeps that reason for the Context row. Each step logs a `compaction.presummary_*` line. Nothing shows in the chat.

**Slice 4, swap-in.**
- First a pure refactor: the part of `summarizeIntoNode` after the summary text exists (about `index.svelte.ts:2240-2350`: save the node, episode files, ledger, manifest, notes refresh, the Claude merge, pre-encode) becomes `finishCompaction(...)`, with existing tests green.
- Then `compactConversation`, after its cut (`index.svelte.ts:390`), calls `presummary.take(convId, path, cut)`. `take` removes the draft before any `await`, so two compactions cannot both use it. It runs `assessDraft`. If the answer is `usable`, the node gets `appendNotes(earlier, draft.summary)`, `kept` counts every message from the draft's cut to the end, `preparedEarlier: true` is set, and then `finishCompaction` runs. Any other answer runs today's path unchanged.
- Correctness, each with a test: the summary covers exactly `coveredIds`; every message after them reaches the next request as written (no lost turns); never fewer kept than the setting asks; a draft is used once; the notes hash is checked again at swap time. Pins, the summary tree, episodes and notes are written only by `finishCompaction`, as today.
- A send that arrives WHILE a draft runs, at the point: the run is aborted and today's foreground compaction runs (known limit, counted in the log).
- Tests: unit tests with fake timers and a stub writer covering the trigger, the quiet wait, abort on each entry point, a stale answer dropped, busy, 409, failure growth, a draft that is too old, and a used draft. Also one client test against the throwaway store with a slow fake small model: the chat crosses 60%, a draft appears, and Send swaps it in with zero summary calls at send time.

**Saving the draft to a file (owner answer 3, part of builder A; HIGH, in the Opus review).** A finished draft survives an app restart.
- Where: `presummary.json` in the chat's own folder, `ChatDirs.chat(conv)` (`store/src/chatstore/chatdirs.py:207`), added to `OWN_NAMES` (line 31). The id is checked by `check_id` (line 59). A path from a request is never used. Routes `GET`, `PUT` and `DELETE /api/conversations/<id>/presummary` need the page token (`x-margin-ui`).
- Format: one JSON object `{version: 1, draft: PresummaryDraft, sha256}`, where `sha256` is taken over the draft's JSON. No chat text is stored outside the draft's own summary.
- Size cap: 256 KB. A bigger `PUT` gets 413. A bigger file found on load is deleted.
- Write: a temp file in the same folder (`O_CREAT|O_EXCL`, mode 0600), fsync, `os.replace`, then fsync the folder. This is the same pattern as `approval.py:102`.
- Crash safety: leftover temp files are deleted on load. A damaged or unreadable file, a wrong version, a wrong `convId` or a hash mismatch is deleted and logged, never an error. In all these cases there is simply no draft.
- Load check: the store checks only the shape, size and hash. The page then runs `draftIsValid` against `activePath()` before the draft counts: the same base node, the same recipe and notes, `coveredIds` a prefix of the chat, and the text hash equal. If any of these fail, the page drops the draft and sends `DELETE`. A draft from a file is used only through `take` at compaction, like one in memory.
- Cleanup: on swap-in, `take` sends `DELETE` before the node is written. A crash after that loses one background summary and never uses a draft twice; if the node were written first, the new base node would make the file invalid anyway. Manual Compact, `regenerateCompaction` and a new draft replacing an old one delete or overwrite the file. Chat delete removes the file in the store's delete handler (`server.py:403`).
- Tests (store, pytest, throwaway data folder), one for each rule above:
  - a round trip;
  - an id with `../`, which is refused;
  - 413 above the cap;
  - mode 0600;
  - a crash between the temp write and the rename leaves the old file whole, and the temp file is gone after the next load;
  - a damaged file, a wrong version and a hash mismatch, each deleted with no error;
  - deleting a chat removes the file;
  - no page token gives 403.
- Tests (page, unit):
  - a draft loaded after an edit to a covered message is dropped and deleted;
  - swap-in deletes the file before writing the node;
  - after a restart, a draft from the file is swapped in at Send.

## Builder B: slices 5 and 6, the Context row and measuring (NORMAL, after A merges)

**Slice 5, what the person sees.**
- The toggle "Prepare the summary in the background" sits under the auto-compact setting. It is autosaved.
- One row in `components/app/context/ContextView.svelte`, derived in `stores/context-panel.svelte.ts`. It shows one line: "Summary: preparing" (pulsing grey), "Summary: ready, 14:02" (green dot), "Summary: not prepared, memory is low", or no row.
- The compaction node's record line in `ChatMessageCompaction` shows "Prepared earlier".
- One real-Electron e2e, `desktop/test/presummary-row.mjs`, on a throwaway store with a scripted fake model and a slow fake small model, run at 1440, 1024, 768 and 390. It asserts `data-state` preparing, then ready, then the node's `data-prepared`, with no horizontal overflow and tap targets of at least 44 px on touch widths.

**Slice 6, measuring that the chat no longer waits.** The script `desktop/test/presummary-wait.mjs` uses the stubs, never a real model.
- The stubs: a scripted chat model, and a small model that takes 8 s.
- The same seeded chat sits just under the auto point, and one Send crosses it. The number is the first-word wait of that Send, taken from the real instrument (`utils/wait-probe.ts`, `model-first-word.log`).
- Before (setting Off) is the positive control: the wait is at least 8 s. After (On, draft ready): under 2 s.
- The before and after numbers go in the PR and in `docs/PERFORMANCE.md`.
- Night eval line (run ONLY when the owner says): the real small model's draft time, the free memory with both models loaded, and how often agent runs leave the draft too old. These set the memory limit and decide whether the default turns On (decision 4).

## Open questions for the owner

## Owner answers (2026-12-14)

1. A Send at the point while a draft is running stops the draft, and the compaction runs as today.
2. Low memory: the background summary route refuses with 409 `memory-short` (builder A, store side). The Context row shows "not prepared, memory is low".
3. The draft is also saved to a file, so a finished draft survives a restart (section above, HIGH).
4. The toggle on screen ships with builder B, with the Context row.
