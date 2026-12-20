# UI changes history

The dated notes, test logs and review stories that used to sit in [UI changes](../UI-CHANGES.md). They are kept as they were written (first person, one day's scores, a few lines the code has since replaced, each marked). Read UI changes for what is true now.

Back to the [docs index](../README.md).

## Where chats live: the settings check

- The Hugging Face sign-in is kept there too.
- Real-app check (`desktop/test/prefs.mjs`, 7/7): a change lands in the file, a brand-new profile shows it, old browser settings move once, and a file that has settings is never overwritten.

## Settings save themselves: as first written (2026-12-09) and its test log

Settings used to wait for a "Save settings" button floating at the bottom right, far from the control you changed (2026-12-09: "how do i even know we need to change that"). Now:

- Real-app check (`desktop/test/settings-autosave.mjs`, 94/94 at 1440, 1024, 768 and 390): saved state shown and gone by itself, value in the settings file and after a reload, the bar and Edited mark appear only for an explicit setting, Discard puts the old value back, an edit survives leaving and returning, Save writes it, nothing covers the bar and its buttons are 44px tall on touch widths.

## Compaction: token budget, automatic compaction and gauge, the checks that were run

- Before this, the UI compacted only when you clicked.
- Checked with the real model: a made-up 24.6k-token chat, one message sent in the UI. It compacted by itself and answered (`desktop/test/autocompact.mjs`).
- A message that never got an answer is taken out and sent again after a compaction (`/compact` on such a chat). Checked with the real model (`desktop/test/recover.mjs A`).

- **A chat that is already far over the window is not rescued.** The dialog says "This chat is too long" and offers "Start a new chat" (`desktop/test/toolong.mjs`, real server).
- Not checked: a long real tool loop that overflows in the middle of a run (unit-tested only).

- The estimate is a lower bound. It counts the notes and the summary, but not the tool definitions. It counts the notes only once they are loaded in the page.
- Real-app check (`desktop/test/observability.mjs`, with `/slots` faked as busy): the node got a size far below the old one, and the log shows the whole compaction.

## Compaction in the middle of a run: tests and real-app check

- Unit-tested (14 cases). One case checks that the newest step survives a tiny budget. A test found that the cut could land after the last message.
- Real-app check with only the model scripted (`desktop/test/midrun.mjs`, 14 reads of about 20,000 characters, real tool server):
  - Requests grew from 13k to 130k characters.
  - The 9th request carried the summary and was 30k.
  - All requests kept every tool call with its result.
  - The newest read was in the final request word for word. The oldest was not.
  - The stored chat kept all 14 tool results.
- Not checked: a real summary written by the small model in the middle of a run (the check uses a fixed one).

## Repeated compaction: the four-round story

Test: `desktop/test/cycles.mjs`, real model.

- Four compactions in a row all worked, and every one was answered.
- What fades is detail. Each summary summarizes the previous one. A planted fact was lost by the third (before the prompt asked to carry every concrete fact forward).
- With the carry-forward rule in the prompt, a full run of four compactions (real model) still lost the planted fact. It was in summaries 1 and 2, and gone from summary 3. The model then said honestly that it had no secret word.
- So the prompt does not stop the fading with the small summary model. Things that must never be lost belong in `progress.md` / `rules.md`, which every chat loads again.
- The small summary model's replies often hit its 1,500-token limit. 11 of 54 logged generations stopped at exactly 1,500, and many more stopped at 1,420-1,499. Real summaries were 730-930.
- So the app used to switch to the chat model, which blocks the chat for minutes. Now the limit is 4,096. When a summary model is set up, a failure shows an error instead of switching to the chat model (`SummaryError.fallback` in `services/summary.ts`). The store sends `fallback: true` only when no summary model exists. This needs a store restart to take effect.
- Why it writes so long was not measured then. Later finding (2026-12-07, branch `fix/summary-token-limit`): the small model thinks first, and its thinking tokens count against `max_tokens`, so a long chat can use up the limit before the summary is written. Turning thinking off made it answer "no conversation provided" on a 24k-token chat, so it stays on. The limit is a fixed 4096 in `summarize.py`; deriving it from the input size did not improve fact survival (PR #75, measured, noisy).

## Notes are added to: the four-round run

- Over the cap, it falls back to summarizing everything again (this loses detail).
- Unit-tested, and run for real (`desktop/test/cycles.mjs`, four rounds). The notes grew 2,358 -> 4,863 -> 7,765 -> 9,991 characters. So earlier text is kept and new text is added, as intended.
- **It did not save the planted fact.** The small model left it out of the very first summary (a one-line request among 12 messages of repetitive filler), so there was nothing to keep.
- Adding fixes fading. It cannot fix what the first summary never captured.
- That test text is artificial. With real conversations this is not measured.

## A small model writes the summaries: measurements

- Measured: it is not loaded until needed. The whole request, including loading, took 25 s on a 28k-token chat. It unloaded on schedule, and loaded again on the next request. It uses no memory the rest of the time.
- The main model thinks before it writes. Given a 1,500-token limit, it spent all of it thinking and wrote nothing.
- On the same real 28k-token lecture chat, Gemma took 19-23 s and wrote 283-403 words.

- Gemma's summaries can contain small embellishments. One said you had noted the importance of 'the catch', which you had not. This is one reason progress lives in `progress.md`, which you edit, and not only in a summary.

## Who writes the summaries: what was checked and what was not

- "Test it" asks the provider to summarize a made-up two-line chat, so nothing of yours is sent.
- Checked for real: the screen in the desktop app (pick Claude + haiku, consent, save; Test it returned a real summary; switch back). Codex was checked through the store API with the same made-up chat (5.8 s).
- **Not checked:** a full compaction of a real chat with Claude or Codex as the writer. The page uses the same endpoint the Test button uses.
- To add another provider (opencode is installed here), add it to `PROVIDERS` and `Providers.summarize`.
- Claude as the summary writer worked end to end in a real compaction (the node records `claude:haiku`). See also Limits, each tested.

## Merging the saved summaries: real-app check

Checked in the real app with a scripted model and a fake `claude` (`desktop/test/merge.mjs on|off`):

- With the setting on: the notes start from the merge, episode 3 is saved, and one merge is requested with consent and ends up covering 3. The run log says so.
- With the setting off: the same chat uses its own notes, and no merge is requested.

**Not checked:** a merge made by the real `claude` inside a real compaction, and whether the merged notes are better than appended ones. The experiment is now possible: turn the setting on for a chat and compare.

## Pins: real-app checks, test lists and what was not built then

- Checks: unit tests `pins-block`, `pins-held`, `pins-compaction`; real-app `desktop/test/pins-prompt.mjs` (scripted model, 1440 and 390) and `desktop/test/pins.mjs` (real model):
  - `/pin` put the pin in the store, `pinnedFacts` stayed empty, the command was not sent to the model.
  - The first request's system message held the labelled, fenced pin; the second request had the SAME system message bytes and the new pin once, as a note on the new user message; the third rendered that note the same way.
  - `/unpin` was a note ("removed") and left the system message as it was; after `/compact` the system message held the pins as they are and no note was left.

- Not covered: facts pinned in another chat are not shared. Automatic pins come in later slices of [pins](../plans/pins.md).

- Checks: store `test_autopins.py` (20 real-shaped user lines, 8 pin and 12 do not; a hostile tool result; a private tool; correction; cap; undo; routes), unit `pin-auto`, real-app `desktop/test/pins-auto.mjs` (scripted model, 1440 and 390). Not built: a switch on a page (the command is the switch). The small-model observer is built (below).

- Checks: store `test_pin_observer.py` (fake model server; hostile user and assistant text, a secret-shaped value, pasted text, junk output, busy model, external only with `allowExternal`, caps, silent failure, the real route), unit `pin-auto`, real-app `desktop/test/pins-observer.mjs` (stub small model, 1440 and 390). Not run: the real-model eval (A4m).

## Working notes, episodes: checks

- Checked: store tests `test_workspace_notes.py`, `test_pins_keep.py`, `test_notebook_restore.py`; unit `pins-keep`, `memory-pins`. The real-model desktop test `worknotes.mjs` was removed (its premise, one shared `NOTES.md` per opened folder, no longer exists) and check B2 of `limits.mjs` and check 5a of `confine.mjs` moved to the store tests above and the folder-guard tests.

- Checked with the real model (`desktop/test/episodes.mjs`): the small model's summary left out the planted secret word. The model then searched the transcript file and answered correctly.

## Approve tool calls: the notes as first written. Two lines are wrong now: the checkbox 'Ask before tools leave the opened folder' and 'per browser' are gone (see UI-CHANGES, Approve tool calls)

- This setting replaces the old checkbox "Ask before tools leave the opened folder".
- The setting is per browser (like the other settings).
- Real-app check (`desktop/test/approval.mjs`, only the model scripted): at the default level, a command that lists a folder outside the opened one ran with no card, and the chat store's database read was still blocked. At the middle level, the card appeared.
- Unit-tested. An upstream test that assumed a prompt now names the "ask" level.

## Ask before leaving the folder: the section as first written. Superseded: the card has three answers, links are followed, and there is no setting (see UI-CHANGES and Security)

### Ask before leaving the folder

Code: `utils/folder-scope.ts`, `executeTool` in `stores/agentic`, and the permission card. Setting: "Ask before tools leave the opened folder" (on by default).

- When a chat has a folder and a server tool call reaches a path outside it, the card says "<tool> wants to reach outside the opened folder". It lists the folder and the paths, and offers only **Allow once** or **Reject**.
- It asks every time, even for a tool you set to always allow. Nothing is remembered.
- File tools (`read_file`, `write_file`, `edit_file`, `file_glob_search`, `grep_search`) are checked exactly. Relative paths resolve against the folder. `~` and `$HOME` resolve against the home folder. `..` is followed.
- The store decides what counts as inside the store's own folder (`GET /api/memory?conv=` gives the page its list): `me/`, this chat's folder and its workspace's notes. The page builds no path in that folder. Folders attached to the chat's workspace at *always* count as inside for the file tools; one at *ask* still asks ([Security](../SECURITY.md)).
- Real-model check (`desktop/test/confine.mjs`, 12 checks):
  - Reading and writing outside each showed the card.
  - Reject kept the secret and the file away from the model.
  - A second request asked again.
  - Allow once worked.
  - A read inside the folder showed the normal prompt.
  - Writing its own notes showed no outside card.
- **Limits:**
  - The shell tool is only scanned for obvious paths (`/abs`, `~`, `$HOME`, `..`). A command that builds a path at run time (`cd "$(dirname "$PWD")"`) or runs a script is not seen. This scan only decides whether to ask first; it is not the fence. The fence is the sandbox the command runs in, which stops writes outside the chat's folders but does not stop reads.
  - Symbolic links are not followed (the check is on the written path).
  - MCP tools are not checked.
  - Chats without a folder are not checked.
  - This is a prompt in the page. Anything that talks to `llama-server` directly is not covered.

## Private files of the chat store: the section as first written, with its real-model check. Superseded in part: what is allowed is now the store's per-chat list (see UI-CHANGES)

### Private files of the chat store

Code: `blockedPrivatePaths` in `utils/folder-scope.ts`, and `blockedPrivate` in `stores/agentic`. This is always on. There is no setting.

- The store folder holds every chat: the database, every chat's saved text, and every folder's notes.
- A tool call that would reach anything there is blocked outright. No card, no "allow". The model gets "Blocked: ... is private to the chat app".
- Three things are allowed: this chat's own saved episodes, this folder's working notes, and the two notes files (`rules.md`, `progress.md`).
- This applies with no folder open too.
- A search that starts above the store folder (the home folder, `/`) is blocked, because it would walk into it.
- The shell is scanned for obvious paths to the store folder, and for the store's local web address (`127.0.0.1:8124`), so it cannot simply `curl` every chat. A command that builds its path at run time is not seen by this scan (the write fence still stops it from writing there; it does not stop a read).
- The model is also told where the notes files are (`/api/memory`: the `me/` folder and the chat's own folder). This was added after a chat with the program's folder open searched the repo for them and found nothing.
- Unit-tested (17 cases).
- Real-model check (`desktop/test/privacy.mjs`, 6 checks):
  - With no folder open, reading another chat's saved file was blocked with no card, and the secret never reached the model.
  - The model read the progress notes at their real path.
  - With the program's own folder open, it edited the notes file and did not search the repo.
  - The notes file was restored byte for byte.

## Loop guard: checks

- Unit-tested (9 cases).
- **Checked deterministically** (`desktop/test/loopguard-scripted.mjs`): only the model is replaced by one that repeats the same call. The real UI and the real tool server ran 2 searches, blocked 3, stopped the run, showed the warning, and never asked a sixth time.
- A live run with the real model (`loopguard.mjs`) was inconclusive. Told to repeat a search forever, it ran 3 and then declined. Its calls were not identical, so nothing was blocked. A well-behaved model does not loop on demand.

## Request shape repair: what was seen and what was not explained

**Shape (2) was seen for real.** The run log has a warm-up that failed with exactly `... tool, assistant(tool_calls)`. It is fixed, and has a test that goes red without the fix.

**Not explained:** two earlier `request_failed` events (2026-12-05 22:18 and 22:20, new chats) say the request was only `[system, user]`, and yet the server answered "2 or more assistant messages". The server's check reads only the request's own messages (checked in the llama.cpp source and by replay). So what it received must have differed from what was logged. They have not happened again. The log now records every failed request's shape, so a new one will show it.

## Sandbox machine: tests and the real-model check

### Tests

Tested against real containers (`store/tests/sandbox/test_sandbox_real.py`, 15 tests):

- Escape attempts by number, name and through the proxy are refused. There is a positive control: a normal container does reach the store.
- pip, apt, git, gcc and node work.
- A runaway command is killed at its time limit.
- A 4 GB allocation is killed.
- A process flood stays under 512.
- The Mac's folders are not visible.

**Checked with the real model** (`desktop/test/sandbox-model.mjs`, after a `run.sh` restart):

- The model used `sandbox_run` by itself, not the shell on the Mac, and got the right answer (sum of squares to a million).
- `llama-sandbox` and `llama-sandbox-proxy` appeared in OrbStack.
- The chat got its own folder.
- It started a background job with `background=true`, and checked it five times with `sandbox_check` until it printed ALL-DONE.
- `seq 1 30000` (about 169,000 characters) came back as 3,218 characters with the log file named. The model still read the last number.
- After a `/compact`, it listed its jobs with `sandbox_check` and no number, and found its first command.
- An earlier run of the noisy-output step did not exercise the cut. The model chose to pipe the output into `wc -l` itself. So the prompt now names the exact command.

## Settings > Sandbox: real-app check

Real-app check (`desktop/test/sandbox-settings.mjs`): both switches changed the store's mode, and it was restored. The reset button asks, and Cancel leaves the machine alone.

## /move and /copy: real-app check

Real-app check (`desktop/test/move.mjs`, with the page's store calls redirected to a throwaway store, no model):

- It moved the written files and not the others.
- It switched the folder.
- It listed an ambiguous name and changed nothing.
- `/copy ... all` copied everything.
- An unknown name said so.

## Browser sign-ins: test

- Tested by `desktop/test/signins.mjs` (real Electron, temp profile, 1440/1024/768/390).

## Fixes (store bug, Storybook stories)

## Fixes

### Store bug

Code: `store/src/chatstore/db.py`.

- The bug: reads shared the database connection without the lock. A read that overlapped a write failed ("bad parameter or other API misuse"), and the window said "Cannot reach the chat store".
- The fix: reads take the lock now. The test `test_reads_and_writes_at_the_same_time...` fails without the fix and passes with it.

### Storybook stories

The five chat-screen Storybook stories (`SendFirstMessage`, `Conversation`, `ContinueConversation`, `StopGeneration`, `ServerErrorReply`) had been failing since `9673fc4`. That is when chats moved from the browser database to the chat store. The stories' fake server answered 404 to every chat-store call.

- Fixed: `tests/stories/chat/screen/fake-chat-store.ts` is an in-memory chat store. It follows the same rules as the real one: `add` refuses an existing id, and `between` is half-open. The fake server in `chat-screen.fixtures.ts` answers with it.
- The whole story suite passed 213 of 213, twice in a row.
- One more story, `PdfConversionError`, failed only when all 73 story files ran at once. The first pdf.js load took longer than its 5 s wait. Alone, it passed 3 of 3. Its wait is now 20 s. The checks are unchanged.

## Run log: first catch

- The first real catch was the 400 "Cannot have 2 or more assistant messages at the end of the list" that a user saw in llama-server's log. The request's tail is now recorded, so the next time it happens, the log shows which kind of request built it. I have not found the cause yet, and I changed no message shaping.
- You need to restart `run.sh` to get the copies of the server output. The app events work as soon as the store is restarted.

## Limits, each tested (the old list, with measured numbers)

## Limits, each tested

Tests: `desktop/test/limits.mjs` with the real model. The store checks run against the live store.

- **(Before the folder rule above existed.)** The tools were not confined to the opened folder. With only a test folder open, the model read a file outside it and wrote a new file outside it. Each was behind one UI prompt ("Allow once"). Read worked in 4 of 4 runs. Write worked in 3 of 4 (one failure in a combined run was not explained). The prompt is the only gate.
- **A compaction copies the project's working notes into `history/`** (it was `notes/history/` until W5). This was seen in 2 of 3 live runs. The failed run checked after a fixed 3 seconds. With polling, the copy was there.
- **Too-long notes** (store, live HTTP): they are shown cut, and the model is told to tidy them. The full copy is saved, and the original is untouched. Not checked through the model.
- **No folder open:** nothing is injected (store, live).
- **A folder deleted after it was opened:** the store silently forgets it (no path, no notes, no warning). Its notes folder stays on disk. Not fixed.
- **Claude as the summary writer** worked end to end in a real compaction (the node records `claude:haiku`). On meaningless filler text, it answered "I can't produce this summary". On a realistic made-up conversation, it kept the planted details and the "not started" states. A refusal-style reply on nonsense input is a test artifact, but the app would store it as the summary.
- **Context window and KV cache** (`run.sh`, `CONTEXT`, default now 65,536; it was 32,768):
  - Qwen4's file header says: 40 layers, full attention every 4th layer (10 layers with a growing cache, 30 with a fixed-size state), 2 KV heads of 256 values, and a trained context of 1,048,576.
  - That is about 11 KB per token at q8_0. It is up to about 21 KB if the sparse-attention "indexer" cache is full size (I did not measure that).
  - 65,536 tokens is about 0.7-1.3 GB. 131,072 is about 1.4-2.7 GB. 262,144 is about 2.8-5.4 GB.
  - These are estimates from the header. They are not measured on this build.
  - The real costs are the re-reading time after a cache miss, and memory pressure. This Mac has 48 GB, the model files are about 32 GB, and swap was 5.2 of 6 GB when I looked.
  - Auto-compaction triggers at the chosen point (70% by default) of the window, so it scales.
  - The small summary model keeps its own 32,768 window. So one summary request is capped by the writer (`inputTokens` in `providers.py`: 24,000 for the small model, 150,000 for Claude, 100,000 for Codex), not by the chat window.
  - You need to restart `run.sh` for a change to take effect. Use `CONTEXT=131072 ./run.sh` to go higher.

## Signed-in browser: upgrade and damaged-file notes

- Upgrading: a permissions file from before this change (stored `defaults: "added"`, tools all marked as changes) is read as strict for this connector. A Blocked or Needs approval that was set for "changes" carries over to reading, so nothing becomes more permissive (screenshot and tabs included), for chats and jobs. A damaged file blocks everything, is never overwritten by a setting change, and one copy is kept per damaged state; "Start again" is refused when the file is fine.

- A damaged permissions file: every tool stays Blocked, and a change to ONE connector is no longer written over it (that erased every other connector's settings). The page says so, the store keeps a copy, and "Start again" (a confirmation, sent alone) is the only way to clear it.
- The shared card's third button is now **Reject** everywhere (it was Deny).

## Sidebar flicker: the proof

## Sidebar no longer flickers while the page scrolls (2026-12-09, second report)
- **Cause (the hazard I could prove; the flicker itself did not show in the headless capture, see the PR):** `sidebar-surface` filled the sidebar at 60% see-through and ran `backdrop-filter: blur(24px) saturate(1.5)` on a sticky box next to the scrolling page (and over page text while peeking). That layer is re-worked against whatever paints behind it. The rows themselves were steady: with the real app, 33 chats, 3 pinned, the polls and a new chat firing, no row was created again, no style changed and no layout moved while the main column scrolled.
- **Fix:** the sidebar fill is solid (`--sidebar-background` is the muted tint laid on `--surface-page`) and `sidebar-surface` has `backdrop-filter: none`. The width transition no longer lists `backdrop-filter`.
- **Same pattern elsewhere:** `chat-form-surface` and `card-surface` are solid but still blurred behind; they now have no backdrop filter either.
- **Guard:** `tests/unit/floating-surface-guard.test.ts` and `desktop/test/sidebar-flicker.mjs` (real app: rows not recreated, no style or class churn, no backdrop filter).

## Context tab: build notes

- Not built yet: screens for Messages, Tools, System prompt and Folder description (the plan's 3.2).

## Home retries a failing chat model: the original text

### Home retries a failing chat model (C-172)

- When the chat model fails (alive but every request fails, or nothing answers), Home's Systems line says "Retrying the chat model: try 2 of 3, next in 15s." with a pulsing grey dot. The tries are 5 s, 15 s and 45 s apart; each is a fresh look at the model, not the 30 s cache. Home reads the page every 2 s while this runs.
- After the third try the line says "Down: the chat model did not come back after 3 tries, so Margin stopped trying." with a red dot and one Restart button (Start when the model is stopped). It does not loop and does not hide the failure. When the model answers, the line and the button go away and a later failure gets a fresh set of three tries.
- Each step is a line in the Model health log: `retry.start`, `retry.try`, `retry.gave_up`, `retry.reset`.
- What it does not do: it never restarts anything by itself. A model that has died is restarted by the app's own watchdog (C-187); a model that is alive but failing is restarted only when the person presses Restart. The Systems page still shows "Running but failing" as before (it does not show the countdown yet). Tries advance only while something asks for the health (Home or the Systems page open).
