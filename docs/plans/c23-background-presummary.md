# C-23: Background pre-summary (plan, no code yet)

Board line: "Background pre-summary like opencode: start the summary at ~60% full in the background and swap it in when compaction is due, so the chat never waits."

This is a plan for the owner to read and decide. Nothing here is built.

## 1. The problem, in plain words

When a chat gets near full, Margin folds the old part into a short summary (a "compaction"). Today that happens at the worst moment: the person presses Send, Margin sees the chat is past the auto-compact point (70% by default), and it writes the summary first. The person waits for the summary, then for the model to read the shorter chat, and only then does the answer start. On the local model that is tens of seconds to minutes.

The model is idle most of the time (while the person reads and types). That idle time can write the summary early. When the point comes, the summary already exists and is swapped in at once.

## 2. What exists today

- `shouldAutoCompact` (`ui/apps/chat/src/lib/stores/chat/index.svelte.ts`) runs inside `sendMessage`. It reads the whole branch (`activePath()`), estimates tokens plus the new message, and compares with `window x autoCompactFraction` (`utils/compaction-setting.ts`: 60, 70 or 80%, default 70, or Off).
- `compactConversation` takes the branch after the last compaction, sets aside an unanswered last message, finds the cut (`compactionCut`, `preserveWithinBudget` in `utils/compaction.ts`: the last 5 steps or 3000 tokens stay as written), adds an empty compaction node, then calls `summarizeIntoNode`.
- `summarizeIntoNode` does all the slow work while the chat is locked (`setChatLoading`):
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
- The pre-summary setting is on (it is its own setting, Off until slice 5) and the window size is known. Auto-compact may be Off: the draft then serves the manual Compact button (owner, 2026-12-11). With auto-compact Off the draft point is measured from the default auto point (70%), so it starts at 60%.
- The chat's estimated size passes the auto point minus 10 points (60% when the point is 70%, 50% when 60%, 70% when 80%). Decision: relative to the setting, not a fixed 60%, so a person who lowers the point still gets a draft before it. With the default it is the 60% on the board.
- The chat is idle: no reply streaming, no agent run, no compaction, and the store's model-idle check says yes. Wait a short quiet time (10 s) after a turn ends, so a quick follow-up never starts one.
- There is something to cut (`compactionCut` is not null) and no valid draft yet.

Stop it at once (abort the request) when the person sends a message, starts an agent run, switches chat, or closes the app. The chat always comes first.

Do not start another one until the chat has grown by 10% of the window since the last attempt, so a failing writer is not hammered.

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
- `kept`: how many steps it left uncovered, and `createdAt`.

Decision: keep it in memory in the chat store of the UI first, not in the database. Reason: a lost draft only costs one idle summary, a stored draft needs a store route, a file format and cleanup. Slice 5 can persist it (a small JSON file in the chat's own folder, written atomically, a damaged file ignored) if the owner wants the draft to survive a restart.

### 3.4 When it is invalid

The draft is tied to the messages it covers, not to the leaf. So:
- Switching to a sibling branch, or editing, regenerating or deleting something AFTER the covered messages: the draft stays valid. Only the tail changed.
- Editing, deleting or regenerating a covered message creates a different path: `coveredIds` is no longer a prefix of the current path, or the hash differs. The draft is dropped.
- A new compaction (manual or auto) changes `baseNodeId`: the draft is dropped.
- A change to the earlier notes (the Claude merge, a restore) changes the `append` hash: dropped.
- Changing the compaction prompt, the writer, or the steps kept: dropped.
- Deleting the chat: dropped.

The check is one pure function: `draftIsValid(draft, currentPath)`. It runs at swap time and before any display. A draft is never used when unsure.

### 3.5 Swap-in

`compactConversation` first asks for a valid draft. If it has one:
- The cut is the draft's last covered message, as long as it is at most 2 steps before today's cut. Then up to 2 extra steps stay as written (never fewer than the setting asks), and the next compaction folds them. If the chat moved further than that, the draft is dropped and the normal compaction runs. (Number 2 is a question for the tests, see 8.)
- The compaction node is filled at once with the draft (joined to the earlier notes with `appendNotes`), `kept`, size before and the writer.
- The rest of `summarizeIntoNode` after the summary text exists runs as before: save the episode files (the episode number is read at swap time), the ledger and manifest, refresh the notes, the optional Claude merge, the pre-encode. This part is moved into its own function so the foreground and the draft share it (one path, no copy).
- The unanswered-message handling and the queued-message handling stay as they are.

What still takes time at swap: the chat model re-reads the new short prefix (the summary plus the kept steps, about 4 to 6k tokens). That is seconds, not the minutes of writing a summary. It cannot be done early because the prefix does not exist until the swap.

### 3.6 Paging

- The draft is built from `activePath()`, the whole current branch, never from the window. A long chat held a page at a time gives the same draft as a short one.
- The draft keys on message ids, so scrolling, loading older pages and the window size never change it.
- One read per run: the trigger reads the path once and passes it down to the check, the cut and the request. This is the "read the path once" fix from C-243 item 3; the pre-summary must not add a fourth read. At 60% it reads the whole chat only when the check passes, never on every keystroke.
- Streaming: the check runs after the turn ends and the message is saved, so the streaming copy in the window is already final.

### 3.7 What the person sees

Nothing happens in the chat. No spinner, no message, no toast, no error dialog (the person did not ask for it).

- The Context tab (`ContextView`, one component, also used by the phone gauge drawer) gets one quiet row under the compaction setting: "Summary: preparing", "Summary: ready, saved 14:02", or nothing. Status uses a shape and words, as the design rules ask: pulsing grey while preparing, green dot when ready (healthy status only). It is derived from the draft through `context-panel.svelte.ts`.
- When the point is reached, the compaction node appears at once. Its record line says "Prepared earlier" next to the usual before and after sizes.
- The Compact button works the same, and is instant when a draft is ready.
- A failed draft is a log line only (`logEvent('compaction.presummary_failed', ...)`) and the normal compaction still works. The Context row says nothing for a failed draft; it shows no row.
- A new setting "Prepare the summary in the background" on the auto-compact setting, autosaved (it is a toggle, so no explicit Save), default Off until the owner has measured it (see slice 5).

### 3.8 Cost on the local model and the GPU

- The summary model (gemma-4-E4B) runs with all layers on the GPU (`docs/PERFORMANCE.md`). Measured there: a 3.2k-token page and a 300-token answer took 13.6 s on the GPU. A summary of 20 to 30k tokens of chat will take roughly 30 to 90 s. This is a guess to confirm in slice 2 on the real model.
- The chat model stays loaded while the small one loads. On a Mac with little memory that can swap. The store already keeps the small model loaded only while in use and unloads it after, so the extra memory is held for the minute the draft takes, not all day. Slice 2 measures memory pressure with both loaded.
- While the draft runs the GPU is shared, so a send that arrives mid-draft would be slower. That is why the draft is aborted at once on a send, and why it waits for a quiet moment. The abort frees the small model; the chat model never waited on it.
- The cost of a wasted draft (the person never reaches the point, or edits a covered message) is one idle summary. At most one draft per chat at a time, and at most one chat at a time across the app (a queue of one), so many open chats never load the GPU together.
- No extra tokens for the chat model, no cloud use.

## 4. Files to touch

UI (`ui/apps/chat/src/lib`):
- `utils/presummary.ts` (new, pure): the draft type, the trigger check (`shouldPrepare`), `draftIsValid`, the cut rule for a draft, the retry rule.
- `stores/chat/presummary.svelte.ts` (new): the runner. One run per chat, a queue of one, the quiet wait, abort on send, a generation counter so an old answer is dropped (same pattern as the paging loads).
- `stores/chat/index.svelte.ts`: call the runner after a turn ends; abort it at the start of `sendMessage`, an agent run and chat switch; `compactConversation` asks for a draft; split the part of `summarizeIntoNode` after the summary text into `finishCompaction(...)` so both paths share it. The file is 2456 lines, so new code goes in the new files and the split moves code out of it, not into it.
- `services/summary.ts`: confirm the abort signal reaches the store route (it does today for compaction); no change expected.
- `constants/compaction.constants.ts`: the lead of 10 points, the quiet wait, the growth step, the extra steps allowed.
- `stores/settings` and the settings page: the toggle (one more key, added to the autosave list as an autosaved key, not an explicit Save).
- `components/app/context/ContextView.svelte` and `stores/context-panel.svelte.ts`: the row.
- `components/app/chat/ChatMessageCompaction`: the "Prepared earlier" mark.

Store: none for slices 1 to 4. Slice 5 (optional) adds a draft file route.

Docs: `docs/ARCHITECTURE-MEMORY.md` (section B, "One compaction, step by step", and its picture source in `docs/diagrams/`), `docs/ARCHITECTURE.md` section 4, a line in `docs/PERFORMANCE.md` for the measured cost, and the board line for C-23.

## 5. Slices (small PRs)

1. Pure logic and tests: `utils/presummary.ts` only. Trigger, validity, cut rule, retry rule. No behaviour change.
2. The runner behind the setting, default Off: starts when idle, aborts on send, keeps the draft in memory, logs every step. Nothing uses the draft yet. Measure time and memory on the real small model and put the numbers in the PR and in `docs/PERFORMANCE.md`.
3. Swap-in: `finishCompaction` split out (a refactor with the existing tests passing first), then `compactConversation` uses a valid draft. Test the whole path.
4. The Context row and the "Prepared earlier" mark, with the Electron test at 1440 and 390 wide.
5. Measure on a real long chat, then ask the owner to turn the default on. Optional: persist the draft.

Each slice is its own PR. Slices 3 and 4 depend on 2. Slice 1 can start now.

## 6. Tests

Failing test first, as the rules say.

Unit (`npx vitest run --project=unit`):
- Trigger: below, at and above the point; pre-summary setting off; auto-compact Off (draft still made); window unknown; nothing to cut; already a valid draft; growth step after a failure.
- Validity: a sibling switch after the covered part keeps it; an edit, delete or regenerate of a covered message drops it; a new compaction drops it; a changed prompt, writer, preserve setting or earlier notes drops it; reordered ids drop it.
- Cut rule: the draft is 0, 1, 2 and 3 steps behind; never keeps fewer steps than the setting.
- Paging: a chat held a page at a time (window of 50, path of 300) gives the same draft key as the whole path; the path is read once per run.
- Runner: one run per chat; a send aborts it; an answer after a chat switch is dropped; a second chat waits for the first.
- Real-shaped data: build the messages from a real exported chat (tool calls, attachments, an earlier compaction node), not hand-made records.

Real tests:
- Client test against the throwaway store with a fake summary server: a long chat crosses the point, a draft appears, Send swaps it in without a call to the summary route at send time.
- Desktop e2e (`desktop/test/*.mjs`, throwaway profile and ports, never 8123 or 8124): the Context row, the node mark, at 1440 and 390 wide, no horizontal overflow.
- The measurement in slice 2 against the real small model on this Mac.

## 7. Failure cases (each has a test)

- The person sends while the draft runs: abort, send proceeds at once, no error shown.
- The summary model fails, is missing, times out or the output was cut at its limit: no draft, a log line, a retry only after the chat grew 10%. A foreground compaction still works.
- The writer returns empty text: no draft.
- The chat changes while the draft runs (edit, regenerate, delete, branch switch inside the covered part): the answer is dropped by the generation counter and the validity check.
- A compaction (manual) starts during the draft: abort the draft; the manual one wins.
- The chat is deleted, or the app closes: abort; the store unloads the small model when idle (it also cleans a leftover on start).
- The covered part is bigger than the writer's window: use the same `fitForSummary` cut as today; if even that cannot fit, no draft.
- Two chats cross the point together: one at a time.
- The Claude merge or a restore changes the earlier notes between the draft and the swap: the append hash differs, the draft is dropped.
- A draft that is valid but the chat has grown past the extra-steps limit: dropped, normal compaction.
- Memory pressure from two models: measured in slice 2; if it swaps, the runner refuses to start when free memory is low (needs an owner-visible rule, see question 3).
- A summary written for a chat whose text must not leave the machine: the writer is local only (question 1).

## 8. Decisions

Decided by the owner, 2026-12-11:

1. **Local writer only: yes, for now.** The pre-summary uses only the local small model, never Claude or Codex, whatever "allow external" says (C-256 stays separate). A background draft must not send chat text out when nobody pressed anything.
2. **A draft is also prepared when auto-compact is Off: yes.** It is for the manual Compact button, which then answers at once. The new pre-summary setting, not the auto-compact setting, decides whether drafts are made.

3. **Memory short for two models at once: skip silently.** Slice 2 measures free memory with the chat model and the summary model both loaded and sets the limit. Below it the draft is not started. Nothing appears in the chat and no toast; the skip is a log line, and the Context tab row may say why ("not prepared: memory is low") for anyone who looks. The next compaction then waits for the summary as it does today.

4. **Default Off (owner, 2026-12-11).** The new setting ships Off. Slice 5 measures memory, draft time and the effect on reply speed on a real long chat; it turns the default On only if those numbers hold.
