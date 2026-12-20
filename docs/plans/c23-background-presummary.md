# C-23: Background pre-summary (plan; slice 2, the store side, is built)

Board line: "Background pre-summary like opencode: start the summary at ~60% full in the background and swap it in when compaction is due, so the chat never waits."

## 1. The problem, in plain words

When a chat nears full, Margin folds the old part into a summary ("compaction"). Today that happens when the person presses Send past the auto-compact point (70% default): they wait for the summary, then for the model to re-read the shorter chat, tens of seconds to minutes locally. The model is idle most of the time, so that time can write the summary early and the swap is instant.

## 2. What exists today

- `shouldAutoCompact` (`stores/chat/index.svelte.ts`) runs inside `sendMessage`, on the whole branch (`activePath()`), against `window x autoCompactFraction` (60, 70, 80% or Off).
- `compactConversation` finds the cut (`compactionCut`, `preserveWithinBudget` in `utils/compaction.ts`: last 5 steps or 3000 tokens stay as written), adds an empty node, calls `summarizeIntoNode`.
- `summarizeIntoNode` (callers: `compactConversation`, `regenerateCompaction`) does all the slow work under the chat lock: keeps earlier notes when they have room, builds the request fitted to the writer's window, asks the small summary model via `summarizeViaStore` (`POST /api/summarize`; loaded on demand, unloaded when idle; chat model writes if the person turned that off), saves the node, episode files, notes, optional Claude merge, and re-encodes the short prefix (`triggerCompactionPreEncode`).
- The Compact button, shortcut and Context tab call the same `compactConversation`. `utils/midrun-compaction.ts` (shrinks tool results inside one run) is out of scope. The chat is paged (`chat-paging.md`): the window is for drawing; anything the model reads uses `activePath()`.

## 3. Proposed design

### 3.1 When it runs

A "pre-summary" is a draft of the summary written while idle. Start when ALL hold:
- The pre-summary setting is on (its own setting, Off until slice 6) and the window size is known. Auto-compact may be Off: the draft serves the manual Compact button (maintainer, 2026-12-11), measured from the default 70%, so it starts at 60%.
- Estimated size passes the auto point minus 10 points (relative to the setting, so a lowered point still gets a draft).
- The chat is idle (no streaming, agent run or compaction; store's model-idle check yes) for a 10 s quiet time.
- There is something to cut and the draft is missing or too far behind (3.5), and the store says the small model is free (3.9).

Stop at once (abort) on send, agent run, chat switch or app close; the abort works end to end only with 3.8. A valid draft that fell behind is replaced while idle (old one used until the new lands), at most once per 3% of window growth. After a failure wait until the chat grew 10% of the window.

### 3.2 Who writes it

Only the small summary model through `summarizeViaStore`, never the chat model: it holds the chat's KV cache, which a background job would disturb and could still be busy at Send. The small model costs nothing unloaded. With the chat model as writer, or no summary model, there is no pre-summary.

### 3.3 What is stored

Per chat: `summary` (new text only), `model`, `coveredIds` (in order, from after the last compaction to the cut), `coveredHash` (text and attachment sizes), `baseNodeId`, `append` (and a hash of the earlier notes; a draft with `append` false must hold a null notes hash, else it is dropped if notes appear), `kept`, `createdAt`. Decision (owner, 2026-12-14): in memory AND saved to `presummary.json` in the chat's folder so it survives restart (file rules in `c23-slices-3-6.md`).

### 3.4 When it is invalid

Tied to the messages it covers, not the leaf. Valid after a sibling-branch switch or edit, regenerate or delete AFTER the covered messages. Dropped on: any change to a covered message (`coveredIds` not a prefix, or hash differs); a new compaction (`baseNodeId`); a change to earlier notes (append hash: Claude merge, restore); a changed compaction prompt, system prompt, writer or steps kept; chat deleted. One pure function `draftIsValid(draft, currentPath)`, run at swap and before display; never used when unsure.

### 3.5 Swap-in

`compactConversation` first asks for a valid draft. The gap is the tokens between the draft's last covered message and today's cut. At most 3% of the window: use the draft's cut (gap messages stay as written, never fewer kept than the setting; next compaction folds them). Bigger: not used, normal compaction runs.
- Known limit: an agent run aborts the draft and no new one starts until it ends plus the quiet wait; a long run from 60% to 70% usually exceeds 3%, so the draft is thrown away. Cost: one idle summary (~20 s of the small model); foreground compaction runs as today. Slice 4 counts use vs gap-drops; slice 6 uses it for the default.
- Why tokens, not steps: an agent run can add dozens of steps, so a step count discarded nearly every draft. 3% is ~1k tokens on a 32k window, under the 3000 kept as written. Slice 3 tunes it.
- The node is filled at once (draft joined to earlier notes with `appendNotes`, `kept`, size before, writer). The rest of `summarizeIntoNode` (episode files read at swap time, ledger, manifest, notes, Claude merge, pre-encode) moves into one shared function (no copy). Unanswered- and queued-message handling unchanged.
- What still takes time: the chat model re-reads the new short prefix (~4 to 6k tokens), seconds, and cannot happen early.

### 3.6 Paging

Built from `activePath()` (whole branch), keyed on message ids, so a paged long chat gives the same draft as a short one. One read per run, passed down (the C-243 item 3 fix); at 60% it reads the whole chat only when the check passes. The check runs after the turn is saved.

### 3.7 What the person sees

Nothing in the chat: no spinner, message, toast or error dialog.
- The Context tab (`ContextView`, also the phone gauge drawer) gets one quiet row under the compaction setting: "Summary: preparing" (pulsing grey), "Summary: ready, saved 14:02" (green dot), or nothing; derived via `context-panel.svelte.ts`.
- At the point the node appears at once, its record line says "Prepared earlier". The Compact button is instant when a draft is ready.
- A failed draft is a log line only (`compaction.presummary_failed`); no row.
- New autosaved toggle "Prepare the summary in the background" on the auto-compact setting, default Off until measured (slice 6).

### 3.8 Cancel must be real (store change)

Today the app aborts, but the store's `/api/summarize` is in a blocking HTTP call (`summarize.py` `_ask`, 600 s timeout) that never notices the hang-up, and the small model runs one job at a time (`-np 1`), so a draft keeps running after Send and the compaction waits behind it. Fix: the store reads the small model's answer as a stream and watches the app's connection; when gone it closes upstream and llama-server stops (as `ModelGate.chat` does). A foreground summary (no `background` flag) also cancels a running draft in the store before its own call. Built in slice 2 (`summary_call.py`: a worker streams while the caller asks `stop()` every 0.2 s; `client_gone.py` peeks the page's socket). Tests: slow fake model sees the close within 2 s; a foreground call during a draft answers in about its own time.

### 3.9 Local only is enforced by the store

A background draft must never use Claude or Codex (maintainer decision 1). The app sends `background: true`; the store answers 409 unless the writer is `local-small` and the small model is set up, calls no provider and never falls back to the chat model. The app treats 409 as "no draft" and logs it (it also reads the writer first; the store check is the one that counts). Built in slice 2 (`summarize_routes.py`); 409 body `reason`: `not-local`, `no-small-model`, `busy`, `cancelled`. A `background` request needs `x-margin-ui` (403 without); calls without the flag need none. Test: fake Claude writer chosen, `background` gets 409, provider called zero times.

### 3.10 Sharing the small model with other jobs

The summary-tree upgrader, pin observer, notebook page summaries and "Learn from my chats" use the same one-job server and do not know about each other. The store gets one "small model lane" (lock with cancel hook, small new file); a draft and each job take it for one call. A background taker finding it busy does not wait in the call: the draft gets 409 busy and retries after its quiet wait; the first three jobs already retry later. "Learn from my chats" (`me_consolidate.py`, scheduler-run, one writer call per scope) takes the lane per call, waits inside its existing `_idle_in_time`, ends "busy" past that, never cancels a holder; if a foreground summary cancels it that scope retries next run. A foreground summary (Send compaction, Compact button, `regenerateCompaction`) takes the lane first, cancelling the holder.
- Built in slice 2 (`small_lane.py`; writers get it via `local_of(..., lane)`; `lane.when_free(...)` is the idle check). A tree node or notebook page finding it busy is not a failure and spends no try. Tests in `test_small_lane_wiring.py` use the real notebook route and writer against a slow fake model so a fake that says "busy" cannot hide a missing lane; a waiting person's summary stops when its page hangs up (`NobodyWaiting`).
- `regenerateCompaction` (second caller) rewrites one node in place from messages above it; never uses a draft; aborts a running draft first and drops it afterwards. Test: regenerate during a draft aborts it, leaves none.

### 3.11 Cost on the local model and the GPU

The summary model (gemma-4-E4B) runs all layers on the GPU (`docs/PERFORMANCE.md`): a 28k-token chat summarized in 19 s; expect ~20 s per draft (the model thinks first, so slice 2 re-measures). The small model loads only while in use, so extra memory is held ~20 s; slice 2 measures memory pressure with both loaded. A send mid-draft is slowed only until the store closes the call (3.8). A wasted draft costs one idle summary; refresh adds at most one per 3% growth; one draft per chat, one chat at a time. No extra chat-model tokens; no cloud use.

## 4. Files to touch

UI (`ui/apps/chat/src/lib`): new `utils/presummary.ts` (pure rules) and `stores/chat/presummary.svelte.ts` (runner); `stores/chat/index.svelte.ts` (2478 lines: hooks only, `finishCompaction` split out); `services/summary.ts` (`background: true`); `constants/compaction.constants.ts`; settings toggle; Context row; "Prepared earlier" mark. Store (slice 2, built): `summarize_routes.py`, `summarize.py`, new `summary_call.py`, `small_lane.py`, `client_gone.py`; the four background jobs check the lane. Draft file route in `c23-slices-3-6.md`. Docs: `ARCHITECTURE-MEMORY.md`, `ARCHITECTURE.md` section 4, `PERFORMANCE.md`.

## 5. Slices (small PRs)

1. Built (PR 569): pure logic and tests, `utils/presummary.ts` only; no separate refresh rule (decision 8); no behaviour change.
2. Built (`Refs #206`): store `background` flag with local-only refusal (3.9), real cancel (3.8), small model lane (3.10); behaves as today without the flag.
3 to 6. Planned in `c23-slices-3-6.md`: Builder A the runner and swap-in (HIGH); Builder B the Context row, toggle and measuring (NORMAL). Real-model numbers come from a night eval, only when the owner says.

## 6. Tests

Failing test first. Unit: trigger, validity, cut rule (gap around 3%, never fewer kept), paging (same key from a window or the whole path, path read once), runner (one per chat, send aborts, busy or 409 gives no draft, late answers dropped), all on data shaped from a real exported chat. Real: client test on the throwaway store with a fake summary server (Send swaps in with no summary call); desktop e2e (Context row, node mark) at 1440/1024/768/390; slice 2 store tests (cancel, local-only, lane); before and after wait from stub models (builder B).

## 7. Failure cases (each has a test)

Send mid-draft aborts and the store closes the call; summary model failing, missing, timing out, cut off or empty gives no draft and a retry after 10% growth; chat edits while drafting drop the answer (generation counter, validity); manual compaction during a draft wins; chat delete or app close aborts; an oversized covered part uses the same `fitForSummary` cut or no draft; two chats cross together one at a time; changed notes drop the draft; low memory refuses to start (decision 3); a non-local writer gets 409; a busy small model gets 409 busy.

## 8. Decisions

Maintainer, 2026-12-11:
1. **Local writer only, for now.** Never Claude or Codex, whatever "allow external" says (C-256 separate); a background draft must not send chat text out unprompted.
2. **A draft is also prepared when auto-compact is Off.** For the manual Compact button; the pre-summary setting decides.
3. **Memory short for two models: skip silently.** Slice 3 measures free memory with both loaded and sets the limit; below it no draft; log line, Context row may say "not prepared: memory is low"; next compaction waits as today.
4. **Default Off.** Slice 6 measures memory, draft time and reply speed on a real long chat and turns it On only if the numbers hold.

Answers to slice 1 questions (2026-12-11):
5. The system prompt is part of what a draft is built with (a change makes it stale).
6. A draft covering past today's cut is invalid (it would keep fewer steps than set).
7. Free memory that cannot be read: fail open (draft starts; only a reading below the limit skips it).
8. No separate refresh rule; it is implied by the 3% gap check.
9. Start point: 10 points before the auto point, only when strictly above it: picker 60 starts at 50, 70 at 60, 80 at 70, Off measured from 70 so 60.
10. The 10 s quiet wait, idle check and lane check are inputs from the slice 3 runner, not the pure rules.

Owner, 2026-12-14 (slices 3 to 6): a Send mid-draft stops the draft and compacts as today; low memory is a store 409 `memory-short`; the draft is also saved to a file; the toggle ships with the Context row (builder B). See `c23-slices-3-6.md`.
