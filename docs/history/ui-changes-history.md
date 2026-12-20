# UI changes history

The dated notes, test logs and review stories that used to sit in [UI changes](../UI-CHANGES.md). Read UI changes for what is true now; a few lines here were replaced by later code (marked).

Back to the [docs index](../README.md).

## Where chats live: the settings check

The Hugging Face sign-in is kept there too. `desktop/test/prefs.mjs` (7/7): a change lands in the file, old browser settings move once, a file that has settings is never overwritten.

## Settings save themselves: as first written (2026-12-09) and its test log

Settings used to wait for a "Save settings" button far from the control (owner, 2026-12-09: "how do i even know we need to change that"). Now they autosave; the bar and Edited mark appear only for an explicit setting, Discard restores the old value, and buttons are 44px on touch widths (`settings-autosave.mjs`, 94/94 at four widths).

## Compaction: token budget, automatic compaction and gauge, the checks that were run

- Before this, the UI compacted only on a click. Now a 24.6k-token chat compacted by itself and answered (real model, `autocompact.mjs`). A message that never got an answer is taken out and sent again after a compaction.
- **A chat already far over the window is not rescued**: the dialog says "This chat is too long" and offers "Start a new chat".
- Not checked: a real tool loop that overflows mid-run (unit-tested only).
- The token estimate is a lower bound: it counts notes (once loaded in the page) and the summary, not tool definitions.

## Compaction in the middle of a run: tests and real-app check

Unit-tested (14 cases; one found the cut could land after the last message). `midrun.mjs` (scripted model, real tool server, 14 reads of about 20,000 characters): requests grew 13k to 130k characters; the 9th carried the summary and was 30k; every request kept each tool call with its result; the newest read was in the final request word for word, the oldest was not; the stored chat kept all 14 results. Not checked: a real summary by the small model mid-run.

## Repeated compaction: the four-round story

`cycles.mjs`, real model.

- Four compactions in a row all worked. What fades is detail: each summary summarizes the previous one. A planted fact was lost by the third, even after the prompt was told to carry every concrete fact forward. **Things that must never be lost belong in `progress.md` / `rules.md`, which every chat loads again.**
- The small model's replies often hit the 1,500-token limit (11 of 54 stopped at exactly 1,500; real summaries were 730-930). The app used to switch to the chat model then, blocking the chat for minutes. Now the limit is 4,096, and when a summary model is set up a failure shows an error instead of switching (`SummaryError.fallback`; the store sends `fallback: true` only when no summary model exists). Needs a store restart.
- Later finding (2026-12-07, `fix/summary-token-limit`): the small model thinks first and its thinking tokens count against `max_tokens`. Turning thinking off made it answer "no conversation provided" on a 24k-token chat, so it stays on. The limit is a fixed 4096 in `summarize.py`; deriving it from input size did not improve fact survival (PR #75, noisy).

## Notes are added to: the four-round run

Over the cap it falls back to summarizing everything again (loses detail). Real run: notes grew 2,358 -> 4,863 -> 7,765 -> 9,991 characters (earlier text kept, new added). **It did not save the planted fact**: the small model left it out of the first summary. Adding fixes fading, not what the first summary never captured. The test text is artificial; real conversations are not measured.

## A small model writes the summaries: measurements

It loads only when needed (a request on a 28k-token chat took 25 s including loading; it unloads on schedule). The main model thinks before it writes: given 1,500 tokens it spent all on thinking. Gemma took 19-23 s and wrote 283-403 words. Gemma's summaries can embellish (one said you had noted 'the catch', which you had not): one reason progress lives in `progress.md`, which you edit.

## Who writes the summaries: what was checked and what was not

"Test it" summarizes a made-up two-line chat, so nothing of yours is sent. Checked: the desktop screen (Claude + haiku, consent, save); Codex through the store API; Claude as writer in a real compaction (node records `claude:haiku`). **Not checked:** a full compaction of a real chat with Claude or Codex as writer. To add a provider (opencode is installed here), add it to `PROVIDERS` and `Providers.summarize`.

## Merging the saved summaries: real-app check

`merge.mjs on|off` (scripted model, fake `claude`): on, notes start from the merge and one merge is requested with consent; off, no merge is requested. **Not checked:** a merge by the real `claude`, or whether merged notes beat appended ones.

## Pins: real-app checks, test lists and what was not built then

- `/pin` put the pin in the store and did not reach the model; the first request's system message held the labelled, fenced pin; the second had the SAME system message bytes and the new pin once as a note on the new user message; `/unpin` left the system message as it was; after `/compact` it held the pins and no note remained (`pins-prompt.mjs`, `pins.mjs`).
- Not covered: facts pinned in another chat are not shared. Automatic pins came in later slices of [pins](../plans/pins.md): store `test_autopins.py` (20 real-shaped user lines, 8 pin and 12 do not; hostile tool result; private tool; correction; cap; undo). Not built: a page switch (the command is the switch). Small-model observer: `test_pin_observer.py`; not run: the real-model eval (A4m).

## Working notes, episodes: checks

Store tests `test_workspace_notes.py`, `test_pins_keep.py`, `test_notebook_restore.py`. The real-model `worknotes.mjs` was removed (its premise, one shared `NOTES.md` per opened folder, no longer exists). `episodes.mjs` (real model): the summary left out the planted secret word; the model searched the transcript file and answered correctly.

## Approve tool calls: the notes as first written. Two lines are wrong now: the checkbox 'Ask before tools leave the opened folder' and 'per browser' are gone (see UI-CHANGES, Approve tool calls)

This setting replaced the checkbox "Ask before tools leave the opened folder" and was per browser. `approval.mjs`: at the default level a command listing a folder outside the opened one ran with no card while the store's database read stayed blocked; at the middle level the card appeared.

## Ask before leaving the folder: the section as first written. Superseded: the card has three answers, links are followed, and there is no setting (see UI-CHANGES and Security)

### Ask before leaving the folder

Code: `utils/folder-scope.ts`, `executeTool` in `stores/agentic`, the permission card. A server tool call reaching outside the chat's folder showed a card with only **Allow once** or **Reject**, every time, even for an always-allowed tool. File tools were checked exactly (`~`, `$HOME`, `..` resolved); the store decided what counts as inside its own folder (`GET /api/memory?conv=`). Workspace folders at *always* count as inside; *ask* still asks ([Security](../SECURITY.md)). `confine.mjs` (12 checks, real model) passed.

**Limits:** the shell was only scanned for obvious paths (a path built at run time is not seen); the scan only decides whether to ask, the fence is the sandbox (stops writes, not reads). Symbolic links were not followed. MCP tools and chats without a folder were not checked. It is a prompt in the page: anything talking to `llama-server` directly is not covered.

## Private files of the chat store: the section as first written, with its real-model check. Superseded in part: what is allowed is now the store's per-chat list (see UI-CHANGES)

### Private files of the chat store

Code: `blockedPrivatePaths` in `utils/folder-scope.ts`, `blockedPrivate` in `stores/agentic`. Always on, no setting. A tool call reaching the store folder (database, every chat's saved text and notes) is blocked outright, no card. Allowed: this chat's episodes, this folder's working notes, `rules.md` / `progress.md`. A search starting above the store folder (home, `/`) is blocked; the shell is scanned for the store folder and `127.0.0.1:8124`, so it cannot simply `curl` every chat (a path built at run time is not seen). The model is told where the notes files are (`/api/memory`), added after a chat with the program's folder open searched the repo for them. `privacy.mjs` (6 checks, real model): another chat's file was blocked and the secret never reached the model; the progress notes were edited at their real path and restored byte for byte.

## Loop guard: checks

Unit-tested (9 cases). `loopguard-scripted.mjs`: with a model repeating the same call, the real UI ran 2 searches, blocked 3, stopped the run, showed the warning, never asked a sixth time. A live run with the real model was inconclusive (it declined after 3, with non-identical calls).

## Request shape repair: what was seen and what was not explained

**Shape (2) was seen for real:** a warm-up failed with exactly `... tool, assistant(tool_calls)`. Fixed, with a test that goes red without the fix.

**Not explained:** two earlier `request_failed` events (2026-12-05 22:18 and 22:20, new chats) logged only `[system, user]`, yet the server answered "2 or more assistant messages". The server checks only the request's own messages (llama.cpp source and replay), so what it received must have differed from the log. They have not recurred; the log now records every failed request's shape.

## Sandbox machine: tests and the real-model check

### Tests

`test_sandbox_real.py` (15 tests, real containers): escape attempts by number, name and through the proxy are refused (positive control: a normal container reaches the store); pip, apt, git, gcc, node work; a runaway command is killed at its time limit; a 4 GB allocation is killed; a process flood stays under 512; the Mac's folders are not visible.

**Real model** (`sandbox-model.mjs`): the model used `sandbox_run` (not the Mac shell), ran a background job with `background=true` and checked it with `sandbox_check` until ALL-DONE; `seq 1 30000` (about 169,000 characters) came back as 3,218 characters with the log file named; after `/compact` it found its first command. An earlier run did not exercise the cut (the model piped into `wc -l` itself), so the prompt now names the exact command.

## Settings > Sandbox: real-app check

`sandbox-settings.mjs`: both switches changed the store's mode and were restored; the reset button asks, and Cancel leaves the machine alone.

## /move and /copy: real-app check

`move.mjs` (throwaway store, no model): moves written files only, switches the folder, lists an ambiguous name and changes nothing, `/copy ... all` copies everything.

## Browser sign-ins: test

`signins.mjs` (real Electron, temp profile, 1440/1024/768/390).

## Fixes (store bug, Storybook stories)

## Fixes

### Store bug

`store/src/chatstore/db.py`: reads shared the database connection without the lock, so a read overlapping a write failed ("bad parameter or other API misuse") and the window said "Cannot reach the chat store". Reads now take the lock; a test fails without the fix.

### Storybook stories

The five chat-screen stories had failed since `9673fc4` (chats moved to the chat store; the fake server answered 404). Fixed with an in-memory `fake-chat-store.ts` with the real store's rules; 213 of 213 passed twice. `PdfConversionError` failed only with all 73 files at once (first pdf.js load over its 5 s wait); its wait is now 20 s.

## Run log: first catch

The first real catch was the 400 "Cannot have 2 or more assistant messages at the end of the list" seen in llama-server's log. The request's tail is now recorded. Cause not found; no message shaping changed. Restart `run.sh` for the server-output copies.

## Limits, each tested (the old list, with measured numbers)

## Limits, each tested

- **(Before the folder rule existed.)** Tools were not confined to the opened folder: the model read and wrote outside it (read 4 of 4, write 3 of 4), each behind one "Allow once" prompt.
- **A compaction copies the project's working notes into `history/`** (was `notes/history/` until W5).
- **Too-long notes** are shown cut and the model is told to tidy them; the full copy is saved. **No folder open:** nothing injected.
- **A folder deleted after it was opened:** the store silently forgets it (no path, notes or warning); its notes folder stays on disk. Not fixed.
- **Claude as summary writer** on meaningless filler answered "I can't produce this summary", and the app would store that as the summary. On a realistic conversation it kept planted details and "not started" states.
- **Context window and KV cache** (`run.sh`, `CONTEXT`, default now 65,536; was 32,768): estimates from Qwen4's header (40 layers, full attention every 4th, 2 KV heads of 256 values), not measured. About 11 KB per token at q8_0 (up to about 21 KB if the indexer cache is full size): 65,536 tokens about 0.7-1.3 GB, 131,072 about 1.4-2.7 GB, 262,144 about 2.8-5.4 GB. Real costs are re-reading after a cache miss and memory pressure (48 GB Mac, model files about 32 GB, swap 5.2 of 6 GB when looked). Auto-compaction triggers at 70% of the window. The small summary model keeps its own 32,768 window, so one summary request is capped by the writer (`inputTokens` in `providers.py`: 24,000 small model, 150,000 Claude, 100,000 Codex). Restart `run.sh` to change; `CONTEXT=131072 ./run.sh` goes higher.

## Signed-in browser: upgrade and damaged-file notes

- Upgrading: a permissions file from before this change (`defaults: "added"`) is read as strict for this connector; a Blocked or Needs approval set for "changes" carries over to reading, so nothing becomes more permissive.
- A damaged permissions file blocks everything, is never overwritten by a setting change (that erased every other connector's settings), and the store keeps one copy per damaged state. "Start again" (a confirmation, sent alone) is the only way to clear it, and is refused when the file is fine.
- The shared card's third button is **Reject** everywhere (was Deny).

## Sidebar flicker: the proof

## Sidebar no longer flickers while the page scrolls (2026-12-09, second report)
- **Cause (the provable hazard; the flicker did not show in the headless capture):** `sidebar-surface` was 60% see-through with `backdrop-filter: blur(24px) saturate(1.5)` on a sticky box beside the scrolling page. The rows were steady (no row recreated, no style or layout change).
- **Fix:** solid sidebar fill, `backdrop-filter: none`; `chat-form-surface` and `card-surface` got the same.
- **Guard:** `tests/unit/floating-surface-guard.test.ts` and `desktop/test/sidebar-flicker.mjs`.

## Context tab: build notes

- Not built yet: screens for Messages, Tools, System prompt and Folder description (the plan's 3.2).

## Home retries a failing chat model: the original text

### Home retries a failing chat model (C-172)

- When the chat model fails, Home's Systems line shows "Retrying the chat model: try 2 of 3, next in 15s." Tries are 5 s, 15 s and 45 s apart, each a fresh look (not the 30 s cache).
- After the third: "Down: the chat model did not come back after 3 tries, so Margin stopped trying." with one Restart button (Start when stopped). No loop. When the model answers, the line goes away and a later failure gets a fresh three tries. Steps are Model health log lines `retry.start`, `retry.try`, `retry.gave_up`, `retry.reset`.
- It never restarts anything by itself: a dead model is restarted by the app's watchdog (C-187); one alive but failing only when the person presses Restart. The Systems page still shows "Running but failing" (no countdown yet). Tries advance only while Home or the Systems page is open.
