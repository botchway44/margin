# C-23: Background pre-summary (plan; slice 2, the store side, is built)

Board line: "Background pre-summary like opencode: start the summary at ~60% full in the background and swap it in when compaction is due, so the chat never waits."

## 1. The problem, in plain words

When a chat gets near full, Margin folds the old part into a short summary (a "compaction"). Today that happens at the worst moment: the person presses Send, Margin sees the chat is past the auto-compact point (70% by default), and it writes the summary first. The person waits for the summary, then for the model to read the shorter chat, and only then does the answer start. On the local model that is tens of seconds to minutes.

The model is idle most of the time (while the person reads and types). That idle time can write the summary early. When the point comes, the summary already exists and is swapped in at once.

## 2. What exists today

- `shouldAutoCompact` (`ui/apps/chat/src/lib/stores/chat/index.svelte.ts`) runs inside `sendMessage`. It reads the whole branch (`activePath()`), estimates tokens plus the new message, and compares with `window x autoCompactFraction` (`utils/compaction-setting.ts`: 60, 70 or 80%, default 70, or Off).
- `compactConversation` takes the branch after the last compaction, sets aside an unanswered last message, finds the cut (`compactionCut`, `preserveWithinBudget` in `utils/compaction.ts`: the last 5 steps or 3000 tokens stay as written), adds an empty compaction node, then calls `summarizeIntoNode`.
- `summarizeIntoNode` has two callers: `compactConversation` and `regenerateCompaction` (see 3.10). It does all the slow work while the chat is locked (`setChatLoading`):
  1. Starting notes: earlier notes are kept word for word when they still have room (`canAppendNotes`), so only the new part is summarized.
  2. Builds the request from the messages before the cut, fits it to the writer's window (`summaryInputLimit`).
  3. Asks the small summary model through the store (`summarizeViaStore`, `POST /api/summarize`). The store loads it on demand and unloads it when idle (`summary_server.use()`). If the person turned that off, the chat model writes it.
  4. Saves the node (`content`, `kept`, size before), saves the original text as episode files (`saveEpisode`, which also returns the ledger and manifest), refreshes the notes, optionally asks Claude to merge, and re-encodes the short prefix on the chat model (`triggerCompactionPreEncode`).
- The Compact button, the shortcut and the Context tab call the same `compactConversation`.
- `utils/midrun-compaction.ts` is a different thing: it shrinks tool results inside one agent run. It is out of scope.
- The chat is held a page at a time (`docs/plans/chat-paging.md`). The window (`activeMessages`) is for drawing only. Anything that builds what the model reads uses `activePath()`.

## 3. Proposed design

### 3.1 When it runs

A "pre-summary" is a draft of the summary, written while nothing else is happening.

Start it when all of these hold:
- The pre-summary setting is on (it is its own setting, Off until slice 6) and the window size is known. Auto-compact may be Off: the draft then serves the manual Compact button (maintainer, 2026-12-11). With auto-compact Off the draft point is measured from the default auto point (70%), so it starts at 60%.
- The chat's estimated size passes the auto point minus 10 points (60% when the point is 70%, 50% when 60%, 70% when 80%). Decision: relative to the setting, not a fixed 60%, so a person who lowers the point still gets a draft before it. With the default it is the 60% on the board.
- The chat is idle: no reply streaming, no agent run, no compaction, and the store's model-idle check says yes. Wait a short quiet time (10 s) after a turn ends, so a quick follow-up never starts one.
- There is something to cut (`compactionCut` is not null) and the draft is missing or too far behind (see 3.5).
- The store says the small model is free (see 3.9).

Stop it at once (abort the request) when the person sends a message, starts an agent run, switches chat, or closes the app. The chat always comes first. The abort only works end to end with the store change in 3.8.

Refresh while idle: a valid draft that has fallen behind (3.5) is replaced by a new one that covers more. The old one is used until the new one lands. At most one refresh per 3% of the window of growth.

After a failure, do not try again until the chat has grown by 10% of the window, so a failing writer is not hammered.

### 3.2 Who writes it

Only the small summary model, through the same store route as today (`summarizeViaStore`). Never the chat model.

Reasons:
- The chat model holds the chat's cache (KV). Using it to summarize in the background would disturb that cache and could still be busy when the person sends. Today's foreground compaction accepts that cost; a background one must not.
- The small model is loaded on demand and unloaded when idle, so it costs nothing while not used.
- If the person chose the chat model as writer, or no summary model is set up, there is no pre-summary and everything works as today.

### 3.3 What is stored

A draft is kept per chat. It holds:
- `summary`: the new text only (not joined with earlier notes).
- `model`: who wrote it.
- `coveredIds`: the ids of the messages it summarized, in order (from the start after the last compaction to the cut).
- `coveredHash`: a short hash of those messages' text and attachment sizes.
- `baseNodeId`: the last compaction node (or none) the draft builds on.
- `append`: whether it was written to be appended to earlier notes, and a hash of those notes.
- The list it is compared against is the messages after the last compaction, the same list the cut index (`compactionCut`) counts in. A draft with `append` false must hold a null notes hash: if it holds none and notes exist later, the draft is dropped.
- `kept`: how many steps it left uncovered, and `createdAt`.

Decision: keep it in memory in the chat store of the UI first, not in the database. Reason: a lost draft only costs one idle summary, a stored draft needs a store route, a file format and cleanup. Slice 6 can persist it (a small JSON file in the chat's own folder, written atomically, a damaged file ignored) if the maintainer wants the draft to survive a restart.

### 3.4 When it is invalid

The draft is tied to the messages it covers, not to the leaf. So:
- Switching to a sibling branch, or editing, regenerating or deleting something AFTER the covered messages: the draft stays valid. Only the tail changed.
- Editing, deleting or regenerating a covered message creates a different path: `coveredIds` is no longer a prefix of the current path, or the hash differs. The draft is dropped.
- A new compaction (manual or auto) changes `baseNodeId`: the draft is dropped.
- A change to the earlier notes (the Claude merge, a restore) changes the `append` hash: dropped.
- Changing the compaction prompt, the chat's system prompt, the writer, or the steps kept: dropped.
- Deleting the chat: dropped.

The check is one pure function: `draftIsValid(draft, currentPath)`. It runs at swap time and before any display. A draft is never used when unsure.

### 3.5 Swap-in

`compactConversation` first asks for a valid draft. If it has one:
- The gap is the tokens between the draft's last covered message and today's cut. If the gap is at most 3% of the window, the draft's cut is used. The messages in the gap stay as written (never fewer kept than the setting asks) and the next compaction folds them.
- If the gap is bigger, the draft is not used and the normal compaction runs. Idle refresh (3.1) is meant to keep this from happening.
- Known limit: an agent run aborts the draft (3.1) and no new one starts until the run ends and the quiet wait passes. A long run from 60% to 70% will usually add more than the 3% gap, so the draft is thrown away.
- That costs one idle summary (about 20 s of the small model, 3.11) and nothing else: the foreground compaction runs as today, with the wait. Slice 4 counts how often a draft is used or dropped for the gap on real agent chats, and slice 6 uses it for the default.
- Why tokens: from 60% to 70% an agent run can add dozens of steps, so a step count threw almost every draft away. 3% is about 1k tokens on a 32k window, less than the 3000 tokens already kept as written. Slice 3 tunes it on real chats.
- The compaction node is filled at once with the draft (joined to the earlier notes with `appendNotes`), `kept`, size before and the writer.
- The rest of `summarizeIntoNode` after the summary text exists runs as before: save the episode files (the episode number is read at swap time), the ledger and manifest, refresh the notes, the optional Claude merge, the pre-encode. This part is moved into its own function so the foreground and the draft share it (one path, no copy).
- The unanswered-message handling and the queued-message handling stay as they are.

What still takes time at swap: the chat model re-reads the new short prefix (the summary plus the kept steps, about 4 to 6k tokens). That is seconds, not the minutes of writing a summary. It cannot be done early because the prefix does not exist until the swap.

### 3.6 Paging

- The draft is built from `activePath()`, the whole current branch, never from the window, and keys on message ids. A long chat held a page at a time gives the same draft as a short one, and scrolling or loading older pages never changes it.
- One read per run: the trigger reads the path once and passes it down to the check, the cut and the request. This is the "read the path once" fix from C-243 item 3; the pre-summary must not add a fourth read. At 60% it reads the whole chat only when the check passes, never on every keystroke.
- Streaming: the check runs after the turn ends and the message is saved, so the streaming copy in the window is already final.

### 3.7 What the person sees

Nothing happens in the chat. No spinner, no message, no toast, no error dialog (the person did not ask for it).

- The Context tab (`ContextView`, one component, also used by the phone gauge drawer) gets one quiet row under the compaction setting: "Summary: preparing", "Summary: ready, saved 14:02", or nothing. Status uses a shape and words, as the design rules ask: pulsing grey while preparing, green dot when ready (healthy status only). It is derived from the draft through `context-panel.svelte.ts`.
- When the point is reached, the compaction node appears at once. Its record line says "Prepared earlier" next to the usual before and after sizes.
- The Compact button works the same, and is instant when a draft is ready.
- A failed draft is a log line only (`logEvent('compaction.presummary_failed', ...)`) and the normal compaction still works. The Context row says nothing for a failed draft; it shows no row.
- A new setting "Prepare the summary in the background" on the auto-compact setting, autosaved (it is a toggle, so no explicit Save), default Off until the maintainer has measured it (see slice 6).

### 3.8 Cancel must be real (store change)

What happens today: the app aborts its request, but the store's `/api/summarize` handler (`summarize_routes.py`, called from `_summarize` in `server.py`) is inside a plain blocking HTTP call (`summarize.py`, `_ask`, 600 s timeout). It never notices the hang-up. The small model's server runs one job at a time (`-np 1`, `ondemand.py`), so the draft keeps running after Send and the compaction on that Send waits behind it. That is slower than today.

Fix, the smallest that works: the store reads the small model's answer as a stream and watches the app's connection. When the app has gone, the store closes its upstream request. llama-server sees the closed connection and stops. `ModelGate.chat` already does this for the chat model (`model_gate.py`, `_Call.cancel`); the summary call reuses that pattern. A draft is one call, so no chunking is needed.

Also, a foreground summary (no `background` flag) cancels a running draft in the store itself, before it starts its own call. That does not depend on the app's abort arriving in time.

Built in slice 2 (`summary_call.py`: the request is read as a stream by a worker while the caller asks `stop()` every 0.2 s; `client_gone.py` peeks at the page's socket). Tests: a fake small model that streams slowly, the client closes the connection, and the fake sees the close within 2 s. A foreground call made while a draft runs gets its answer in about its own time, not the draft's.

### 3.9 Local only is enforced by the store

The route today writes with whatever writer is chosen, which may be Claude or Codex. A background draft must never do that (maintainer decision 1).

- The app sends `background: true` with a draft request.
- For that flag the store answers 409 unless the chosen writer is `local-small` and the small model is set up. It does not call any provider and does not fall back to the chat model. The app treats a 409 as "no draft" and logs it.
- The app also reads the chosen writer before it starts, so it does not even ask. The store check is the one that counts.

Built in slice 2 (`summarize_routes.py`). The 409 body has a `reason`: `not-local`, `no-small-model`, `busy` or `cancelled`. A `background` request also needs the page token (`x-margin-ui`, 403 without it); a call without the flag needs none, as before. Test: with a fake Claude provider chosen, a `background` request gets 409 and the fake provider is called zero times.

### 3.10 Sharing the small model with other jobs

The summary-tree upgrader, the pin observer, notebook page summaries and the "Learn from my chats" job use the same one-job small-model server. Each waits for the chat model to be idle, but none of them knows about the others or about a draft.

- The store gets one "small model lane" (a lock with a cancel hook, a new small file). A draft and each of those four jobs take it for the length of one call.
- A background taker that finds the lane busy does not wait inside the call. The draft gets 409 busy and the runner retries after its quiet wait. The first three jobs already retry later, so they just check the lane too.
- "Learn from my chats" (`me_consolidate.py`, `MeConsolidation`, built in `server.py` with `make_writer(providers, local_of(on_demand, ...))`) is a background job run by the scheduler, never a foreground call. It makes one writer call per scope, so it takes the lane per call.
- If the lane is busy it waits inside its existing idle wait (`_idle_in_time`). Past that the run ends "busy" and tries again next time, as it does when the chat model is busy. It never cancels a holder. If a foreground summary cancels it, that scope counts as a failed attempt and is retried next run.
- A foreground summary (compaction on Send, the Compact button, `regenerateCompaction`) takes the lane first: it cancels the holder as in 3.8 and runs.
- Built in slice 2 (`small_lane.py`; the writers get it through `local_of(..., lane)`, the notebook route takes it directly; `lane.when_free(...)` is the idle check of "Learn from my chats", so a taken lane is waited out inside its idle wait). A tree node or notebook page that finds the lane busy is not a failure and spends no try. Tests: a draft and a notebook summary start together, only one runs, the other is told busy; a draft and a "Learn from my chats" call do the same, and the job ends "busy" without error when the lane stays taken; a foreground call cancels both cases. These are written through the real notebook route and the real writer against a slow fake model (`test_small_lane_wiring.py`: two notebook jobs share the lane, a "Learn from my chats" run ends busy while a notebook job holds it, a person's summary cancels a running notebook job and a running "Learn from my chats" call), so a fake that says "busy" itself cannot hide a missing lane. A person's summary that waits for the lane stops waiting when its page hangs up (`NobodyWaiting`), so the model is not loaded for nobody.

`regenerateCompaction` (`index.svelte.ts`, second caller of `summarizeIntoNode`) rewrites one node's text in place, from the messages above that node. It never uses a draft: its cut is fixed by the node. It aborts a running draft first, and it drops the draft afterwards, because the text of a base node changed (the `append` hash in 3.4 would differ anyway). Test: regenerate during a draft aborts it and leaves no draft.

### 3.11 Cost on the local model and the GPU

- The summary model (gemma-4-E4B) runs with all layers on the GPU (`docs/PERFORMANCE.md`). Measured: a summary of a 28k-token chat took 19 s (header of `summarize.py`). A 3.2k-token page and a 300-token answer took 13.6 s. So expect about 20 s for a draft, longer for a bigger chat. The header also notes the model thinks before it writes, so slice 2 measures again on the real model.
- The chat model stays loaded while the small one loads. On a Mac with little memory that can swap. The small model is loaded only while in use, so the extra memory is held for the 20 s or so a draft takes. Slice 2 measures memory pressure with both loaded.
- While a draft runs the GPU is shared. A send that arrives mid-draft is slowed only until the store closes the call (3.8), which is a moment, not the rest of the draft.
- A wasted draft (the person never reaches the point, or edits a covered message) costs one idle summary. Idle refresh (3.1) adds at most one more per 3% of growth. At most one draft per chat, and one chat at a time across the app.
- No extra tokens for the chat model. No cloud use, because the store refuses a non-local writer (3.9).

## 4. Files to touch

UI (`ui/apps/chat/src/lib`):
- `utils/presummary.ts` (new, pure): the draft type, the trigger check (`shouldPrepare`), `draftIsValid`, the cut rule for a draft, the retry rule.
- `stores/chat/presummary.svelte.ts` (new): the runner. One run per chat, a queue of one, the quiet wait, abort on send, a generation counter so an old answer is dropped (same pattern as the paging loads).
- `stores/chat/index.svelte.ts`: call the runner after a turn ends; abort it at the start of `sendMessage`, an agent run, chat switch and `regenerateCompaction`; `compactConversation` asks for a draft; split the part of `summarizeIntoNode` after the summary text into `finishCompaction(...)` so both paths share it. The file is 2478 lines, so new code goes in the new files and the split moves code out of it, not into it.
- `services/summary.ts`: send `background: true` for a draft; read a 409 as "no draft". The abort signal already reaches the store route.
- `constants/compaction.constants.ts`: the lead of 10 points, the 3% gap, the 10% retry growth, the extra steps allowed. The quiet wait (10 s) is not a constant of the pure rules: the slice 3 runner passes it in as an input (decision 10).
- `stores/settings` and the settings page: the toggle (one more key, added to the autosave list as an autosaved key, not an explicit Save).
- `components/app/context/ContextView.svelte` and `stores/context-panel.svelte.ts`: the row.
- `components/app/chat/ChatMessageCompaction`: the "Prepared earlier" mark.

Store (slice 2, built): `summarize_routes.py` (the `background` flag, the local-only refusal, the connection watch), `summarize.py` and the new `summary_call.py` (stream the answer and close upstream on cancel), the new `small_lane.py` and `client_gone.py`, and the four background jobs (`tree_upgrade.py`, `pin_observer.py`, the notebook route, `me_consolidate.py`) check the lane. Slice 6 (optional) adds a draft file route.

Docs: `docs/ARCHITECTURE-MEMORY.md` (section B, "One compaction, step by step", and its picture source in `docs/diagrams/`), `docs/ARCHITECTURE.md` section 4, a line in `docs/PERFORMANCE.md` for the measured cost, and the board line for C-23.

## 5. Slices (small PRs)

1. Built (PR 569). Pure logic and tests: `utils/presummary.ts` only. Trigger, validity, token-gap cut rule, retry rule. No separate refresh rule: the 3% gap check implies it (decision 8). No behaviour change.
2. Built (this PR, `Refs #206`). Store: the `background` flag with the local-only refusal (3.9), real cancel (3.8) and the small model lane (3.10). The store behaves as today for calls without the flag. Tests as listed in those sections, with fake servers, on a throwaway store.
3. The runner behind the setting, default Off: starts when idle, refreshes, aborts on send, keeps the draft in memory, logs every step. Nothing uses the draft yet. Measure time and memory on the real small model, and put the numbers in the PR and in `docs/PERFORMANCE.md`.
4. Swap-in: `finishCompaction` split out (a refactor with the existing tests passing first), then `compactConversation` uses a valid draft. Tune the 3% gap, and measure how often agent runs make the draft too old (3.5, known limit). Test the whole path.
5. The Context row and the "Prepared earlier" mark, with the Electron test at 1440 and 390 wide.
6. Measure on a real long chat, then ask the maintainer to turn the default on. Optional: persist the draft.

Each slice is its own PR. Slices 3 to 5 depend on 2. Slices 1 and 2 can start now.

## 6. Tests

Failing test first, as the rules say.

Unit (`npx vitest run --project=unit`):
- Trigger: below, at and above the point; pre-summary setting off; auto-compact Off (draft still made); window unknown; nothing to cut; already a valid draft; growth step after a failure; a draft behind by more than the gap refreshes while idle.
- Validity: a sibling switch after the covered part keeps it; an edit, delete or regenerate of a covered message drops it; a new compaction drops it; a changed prompt, writer, preserve setting or earlier notes drops it; reordered ids drop it.
- Cut rule: the gap is just under, at and just over 3% of the window, with few long steps and with many short ones; never keeps fewer steps than the setting.
- Paging: a chat held a page at a time (window of 50, path of 300) gives the same draft key as the whole path; the path is read once per run.
- Runner: one run per chat; a send aborts it; a lane-busy or 409 answer gives no draft and no error; an answer after a chat switch is dropped; a second chat waits for the first.
- Real-shaped data: build the messages from a real exported chat (tool calls, attachments, an earlier compaction node), not hand-made records.

Real tests:
- Client test against the throwaway store with a fake summary server: a long chat crosses the point, a draft appears, Send swaps it in without a call to the summary route at send time.
- Desktop e2e (`desktop/test/*.mjs`, throwaway profile and ports, never 8123 or 8124): the Context row, the node mark, at 1440 and 390 wide, no horizontal overflow.
- The store tests of slice 2 (cancel, local-only, lane), written first.
- The measurement in slice 3 against the real small model on this Mac.

## 7. Failure cases (each has a test)

- The person sends while the draft runs: the app aborts and the store closes the call, so the send's compaction does not wait behind it. No error shown.
- The summary model fails, is missing, times out or the output was cut at its limit: no draft, a log line, a retry only after the chat grew 10%. A foreground compaction still works.
- The writer returns empty text: no draft.
- The chat changes while the draft runs (edit, regenerate, delete, branch switch inside the covered part): the answer is dropped by the generation counter and the validity check.
- A compaction (manual) starts during the draft: abort the draft; the manual one wins.
- The chat is deleted, or the app closes: abort; the store unloads the small model when idle (it also cleans a leftover on start).
- The covered part is bigger than the writer's window: use the same `fitForSummary` cut as today; if even that cannot fit, no draft.
- Two chats cross the point together: one at a time.
- The Claude merge or a restore changes the earlier notes between the draft and the swap: the append hash differs, the draft is dropped.
- A draft that is valid but the chat has grown past the extra-steps limit: dropped, normal compaction.
- Memory pressure from two models: measured in slice 3; if it swaps, the runner refuses to start when free memory is low (needs an maintainer-visible rule, see decision 3).
- A non-local writer is chosen (Claude or Codex): the store answers 409 to a draft request and nothing leaves the machine (decision 1).
- The small model is busy with another background job: 409 busy, the draft is tried later.

## 8. Decisions

Decided by the maintainer, 2026-12-11:

1. **Local writer only: yes, for now.** The pre-summary uses only the local small model, never Claude or Codex, whatever "allow external" says (C-256 stays separate). A background draft must not send chat text out when nobody pressed anything.
2. **A draft is also prepared when auto-compact is Off: yes.** It is for the manual Compact button, which then answers at once. The new pre-summary setting, not the auto-compact setting, decides whether drafts are made.

3. **Memory short for two models at once: skip silently.** Slice 3 measures free memory with the chat model and the summary model both loaded and sets the limit. Below it the draft is not started. Nothing appears in the chat and no toast; the skip is a log line, and the Context tab row may say why ("not prepared: memory is low") for anyone who looks. The next compaction then waits for the summary as it does today.

4. **Default Off (maintainer, 2026-12-11).** The new setting ships Off. Slice 6 measures memory, draft time and the effect on reply speed on a real long chat; it turns the default On only if those numbers hold.

Decided by the maintainer, 2026-12-11 (answers to the slice 1 questions, recorded here):

5. **The system prompt is part of what a draft is built with.** A changed chat system prompt makes a draft stale, like a changed compaction prompt, writer or steps kept.
6. **A draft that covers past today's cut is invalid.** Using it would keep fewer steps than the setting asks.
7. **Free memory that cannot be read: fail open.** The draft starts. Only a reading below the limit skips it.
8. **No separate refresh rule.** "At most one refresh per 3% of growth" stays implied by the 3% gap check.
9. **Start point.** A draft starts 10 points before the auto point, only when the chat is strictly above it: picker 60 starts at 50, 70 at 60, 80 at 70, and Off is measured from the default 70, so 60.
10. **The quiet wait (10 s), the idle check and the small-model-lane check are inputs** passed in by the slice 3 runner, not decided by the pure rules.
