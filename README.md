# llama-ui-lab

The full picture (goals, findings, board, how to resume) is in [harness-lab/BOARD.md](https://github.com/botchway44/harness-lab/blob/main/BOARD.md).

The llama.cpp chat UI, patched so conversations are stored in a local SQLite database on disk instead of inside the browser. Used as a learning chat, and later as a front end for tools (email, a better PDF reader).

## Layout

- `ui/` - a copy of https://github.com/ggml-org/llama.cpp/tree/master/ui (MIT, see `ui/LICENSE.llama.cpp`) at commit c3e91d6 (2026-12-04).
- `store/` - a small Python service (`chatstore`) that owns the SQLite database at `~/.llama-ui-lab/chats.db`. The UI talks to it instead of the browser database (`ui/apps/chat/src/lib/services/remote-db.ts`).
- `desktop/` + `desktop.sh` - the Electron app (below).
- `run.sh` - starts the store and llama-server (with vision, the MTP drafter and the UI) in one go.

## Run it

    cd ui/apps/chat && npm ci && npm run build      # once, Node 24
    ./run.sh                                         # all 8 tools (the default)
    TOOLS=readonly ./run.sh                          # only read_file, file_glob_search, grep_search, get_info
    TOOLS=none ./run.sh                              # no tools
    TOOLS_RUNTIME=docker:ubuntu ./run.sh             # run the tools in a container, not on this Mac

Then open http://127.0.0.1:8123. Chats live in `~/.llama-ui-lab/chats.db`, so they survive browser changes and restarts.
By default the model can write files and run shell commands on this machine (`write_file`, `edit_file`, `exec_shell_command`, `background_task`). The chat UI asks before running a tool until you choose "always allow" for it. That allow-list is saved per browser, like the other settings (localStorage), so it is empty in a new browser or after clearing site data.

## Desktop app (Electron): work on a folder or codebase

    ./desktop.sh                      # open the app
    ./desktop.sh ~/Documents/Github/some-project

It is a window around the same chat app. It does not run a model: it starts `run.sh` if the model is not running (and stops it when you quit), or just attaches if you already started `run.sh`. While the model loads it shows a loading page.

**File > Open Folder** (Cmd+O, also File > Open Recent / Close Folder) picks the project. Then:
- every **new chat starts with that folder as its working directory** (the UI's own `/cwd`: the file tools resolve paths there, and the model is told);
- the model also gets a short **map of the folder** (two levels, `node_modules`/`.git`/build folders skipped), the git branch and state, and the first part of `AGENTS.md`, `CLAUDE.md` and `README.md`, in the system message (`store/src/chatstore/workspace.py`, size-capped, secret-looking files such as `.env` are listed as "(not read)" and never read). The text is identical on every request, so the cache stays valid;
- the tools are the ones from llama-server (`read_file`, `file_glob_search`, `grep_search`, `edit_file`, `write_file`, `exec_shell_command`, ...). The UI asks "Allow once / always" before the first use of each. The Electron app has its own browser profile, so this allow-list starts empty (separate from Chrome); chats are shared, because they live in the store.

Honest limits: the tools are **not confined to the folder**. The folder is where they start and what the model is told; `exec_shell_command` can still reach anywhere your user can, which is why the prompt exists. A confining tool server would be a separate piece of work. Opening another folder reloads the page; old chats keep the folder they were made in. Only macOS was tried.

Tests: `cd desktop && npm test` (helpers), `node test/lifecycle.mjs` (starts/stops servers with a fake `run.sh`, does not touch the real model), `node test/e2e.mjs` (needs `run.sh` up: opens a throw-away project, the real model reads a file in it through the tool and must give back a code word that exists only in that file; deletes its own chat).

Related: [openai/mcpfs](https://github.com/openai/mcpfs) goes the other way (shows MCP servers as a read-only filesystem of tool scripts; Linux FUSE or virtio-fs, a demo). Not used here.

## What we changed in the UI (all in `ui/apps/chat/src/lib`)

- **Chats in SQLite:** `services/remote-db.ts` replaces the browser database. See above.
- **Compaction keeps a token budget** (`utils/compaction.ts`, setting "Compaction preserved tokens", default 3000) and at most 5 steps (was 10 whole steps). On a real 12-step lecture chat, the old rule left about 14,800 tokens (45% of a 32k window) after compacting. The new one leaves about 2,200 (7%).
- **Automatic compaction** (`stores/chat/index.svelte.ts` `shouldAutoCompact`, `utils/context-fit.ts`, setting "Compact automatically when the context is nearly full", on by default): before a message is sent, if the chat plus the notes would use more than 70% of the window (rough sizes), it compacts first. Every request is also shrunk to at most 85% of the window by dropping old tool results (the newest two are kept, then the biggest one is cut), so a tool loop that reads many files cannot hit "request exceeds the available context size" between two compactions. Nothing is deleted from the stored chat. Before this the UI only compacted when you clicked. Checked with the real model: a synthetic 24.6k-token chat, one message sent in the UI, it compacted by itself and answered (`desktop/test/autocompact.mjs`). Also: a message that never got an answer is taken out and sent again after a compaction (`/compact` on such a chat; checked with the real model, `desktop/test/recover.mjs A`). Summary requests that do not fit are cut down (`fitForSummary`), and the app learns from the server's error how far its size estimate is off (`utils/token-scale.ts`, unit-tested). **A chat that is already far over the window is not rescued**: the dialog says "This chat is too long" and offers "Start a new chat" (`desktop/test/toolong.mjs`, real server). Not checked: a long real tool loop that overflows mid-run (unit-tested only); the 70% and 85% shares are my choice, not measured.
- **The summary prompt is strict** (`DEFAULT_PROMPT`): state only what the messages say, never say the user understood or ran something unless they said so, do not choose the next step, list the stage order and which one the user is on, quote the last user message. A summary once said "Stage 1 done, ready for Stage 2" when the user was still on Stage 1. A saved custom compaction prompt (per browser) overrides this default.
- **Repeated compaction** (`desktop/test/cycles.mjs`, real model): four compactions in a row all worked and every one was answered. What fades is detail: each summary summarizes the previous one, and a planted fact was lost by the third (before the prompt asked to carry every concrete fact forward). With the carry-forward rule in the prompt, a full run of four compactions (real model) still lost the planted fact: it was in summaries 1 and 2, gone from summary 3, and the model then said honestly that it had no secret word. So the prompt does not stop the fading with the small summary model. Things that must never be lost belong in `progress.md` / `rules.md`, which every chat loads again. The small summary model's replies often hit its 1,500-token limit (11 of 54 logged generations stopped at exactly 1,500, many more at 1,420-1,499; real summaries were 730-930), so the app used to switch to the chat model, which blocks the chat for minutes. Now the limit is 4,096 and, when a summary model is set up, a failure shows an error instead of switching to the chat model (`SummaryError.fallback` in `services/summary.ts`; the store sends `fallback: true` only when no summary model exists). Needs a store restart to take effect. Why it writes so long is not measured: the log has no text, so I do not know if it is long structured output or repetition.
- **Notes are added to, not rewritten** (`appendNotes` / `canAppendNotes` in `utils/compaction.ts`, used in `summarizeIntoNode`): if the chat already has compaction notes and they are under 5,000 tokens, the next compaction keeps them word for word and adds a summary of only the new messages (read from the original messages, not from the old summary). Over the cap, it falls back to summarizing everything again (lossy). Unit-tested, and run for real (`desktop/test/cycles.mjs`, four rounds): the notes grew 2,358 -> 4,863 -> 7,765 -> 9,991 characters, so earlier text is kept and new text added, as intended. **It did not save the planted fact**, because the small model left it out of the very first summary (a one-line request in 12 messages of repetitive filler), so there was nothing to keep. The adding fixes fading; it cannot fix what the first summary never captured. That test text is artificial; with real conversations this is unmeasured.
- **Store bug fixed** (`store/src/chatstore/db.py`): reads shared the database connection without the lock, so a read overlapping a write failed ("bad parameter or other API misuse") and the window said "Cannot reach the chat store". Reads take the lock now; `test_reads_and_writes_at_the_same_time...` fails without it and passes with it.
- **Working memory: notes the assistant keeps** (`store/src/chatstore/worknotes.py`): each opened folder gets `~/.llama-ui-lab/workspaces/<name>-<hash>/` with `NOTES.md` (goal, plan/TODO, decisions, commands that work, files changed, pointers), `notes/history/`, `notes/` and `work/`. It lives outside the repo (nothing is added to a project) and outside the chat (compaction cannot touch it), and chats on the same folder share it. `NOTES.md` is loaded into every chat on that folder (capped at 6,000 characters, added after the project README limit so a huge README cannot push it out), with instructions to keep it up to date with its file tools and to move finished items into topic files. A copy of the notes is saved into `notes/history/` at every compaction, and before a too-long file is shown cut. The app never deletes or rewrites the file. The page re-reads it when a new chat starts and after a compaction (not on every request, so the cache stays valid). Checked with the real model (`desktop/test/worknotes.mjs`): in chat 1 the model wrote a deploy command into `NOTES.md` with its own file tool; in a brand-new chat on the same folder it answered with that command. Not checked live: the too-long path and the history snapshots (unit-tested only). Chats with no folder open have no working notes.

**Limits, each tested** (`desktop/test/limits.mjs` with the real model; the store checks against the live store):
- **The tools are not confined to the opened folder.** With only a test folder open, the model read a file outside it and wrote a new file outside it, each behind one UI prompt ("Allow once"). Read worked in 4 of 4 runs, write in 3 of 4 (one failure in a combined run was not explained). The prompt is the only gate.
- **A compaction copies the working notes into `notes/history/`**: seen in 2 of 3 live runs; the failed run checked after a fixed 3 seconds, and with polling the copy was there.
- **Too-long notes** (store, live HTTP): shown cut, the model told to tidy, the full copy saved, the original untouched. Not checked through the model.
- **No folder open:** nothing is injected (store, live).
- **A folder deleted after it was opened:** the store silently forgets it (no path, no notes, no warning); its notes folder stays on disk. Not fixed.
- **Claude as the summary writer** worked end to end in a real compaction (the node records `claude:haiku`). On meaningless filler text it answered "I can't produce this summary"; on a realistic made-up conversation it kept the planted details and the "not started" states. A refusal-style reply on nonsense input is a test artifact, but the app would store it as the summary.
- **Periodic memory in files** (`store/src/chatstore/episodes.py`, `services/episodes.ts`): every compaction also saves what it summarized as plain files in `~/.llama-ui-lab/episodes/<conversation id>/`: `episode-NN.transcript.md` (the messages word for word, attachments' text included, each message capped at 20,000 characters) and `episode-NN.summary.md`. The summary the model reads ends with a note saying where those files are and to search them with `grep_search` / `read_file` before saying it does not know. Checked with the real model (`desktop/test/episodes.mjs`): the small model's summary left out the planted secret word, the model then searched the transcript file and answered correctly. The tools must be on (the default) and the UI asks "Allow once" the first time. This is the step the other agents (Claude Code, Codex, Pi) also take. Files are never deleted by the app.
- **Experimental, off by default, not wired into the UI yet: a stronger model merges the files** (`store/src/chatstore/consolidate.py`, start the store with `--claude-consolidate`): in the background it runs `claude -p` (your own Claude login, Sonnet, tools off, run from a clean folder so no project instructions load) on the original transcripts (older episodes as their summaries if they exceed 300,000 characters) and writes `consolidated.md`; endpoints `POST /api/episodes/consolidate` and `GET /api/episodes?convId=&expect=`. **The text of your chats leaves this machine when it runs.** Tested with a fake `claude` and once with the real one on invented text (3 seconds, all facts kept). The UI does not call it or use its result yet.
- **Settings > Summaries: pick who writes the summaries** (`store/src/chatstore/providers.py`, `services/summarizer.ts`, `SettingsChatSummariesTab.svelte`): the small local model (default), the chat model, **Claude** through `claude -p` (choose haiku, sonnet, opus or type a model), or **Codex** through `codex exec` (empty model = its default). The choice is saved by the chat store in `~/.llama-ui-lab/summarizer.json`, so Chrome and the desktop app share it. The list is fixed in the store: the page can only pick from it and can never send a command to run; model names are checked against a strict pattern; a provider that sends text off this Mac is refused until the request says `allowExternal` (the screen makes you tick a box). Claude and Codex are run read-only, with no tools, from a clean folder (`~/.llama-ui-lab/claude-run`) so no project instructions are loaded. "Test it" asks the provider to summarize a made-up two-line chat, so nothing of yours is sent. Checked for real: the screen in the desktop app (pick Claude + haiku, consent, save, Test it returned a real summary; switch back), and Codex through the store API with the same made-up chat (5.8 s). **Not checked: a full compaction of a real chat with Claude or Codex as the writer** (the page uses the same endpoint the Test button uses). To add another provider (opencode is installed here), add it to `PROVIDERS` and `Providers.summarize`.
- **A small model writes compaction summaries** (`store/src/chatstore/summarize.py`, `services/summary.ts`): the UI asks the store, and the store **loads Gemma 4 E4B only for that request** (`store/src/chatstore/ondemand.py`): a llama-server on a free port, shared by overlapping requests, unloaded `SUMMARY_IDLE` seconds (default 120) after the last one. Measured: not loaded until needed, the whole request including loading took 25 s on a 28k-token chat, unloaded on schedule, and loaded again on the next request. It takes no memory the rest of the time. The main model thinks before it writes: given a 1,500-token limit it spent all of it thinking and wrote nothing. On the same real 28k-token lecture chat, Gemma took 19-23 s and wrote 283-403 words, and the UI's default compaction prompt is now richer (goal and how the user wants things explained, what was covered, what the user understood, where we stopped, what is next). Falls back to the main model if the store has no summary model. Switch off with `SUMMARIZER=0 ./run.sh`, change the idle time with `SUMMARY_IDLE=300 ./run.sh` or the setting "Use the summary model for compaction".
- **Learning notes in every chat** (`services/learning-memory.ts`, `withLearningNotes` in `services/chat.service.ts`): the store serves `~/.llama-ui-lab/memory/rules.md` and `progress.md` at `/api/memory`. They go at the start of the system message once, with identical text on every request, so the server cache stays valid. Toggle: "Load my learning notes". Edit the files (they are links to `harness-lab/learning/`), then reload the page.

Gemma's summaries can contain small embellishments (one said you had noted the importance of 'the catch', which you had not). That is one reason progress lives in `progress.md`, which you edit, and not only in a summary.

Settings are still saved in the browser (localStorage), not in the store. Compaction settings and the notes toggle are per browser.

## Why it got slow, and how to see it

The 45-minute replies happened with Safari holding about 33 GB across 165 web processes and swap nearly full. Closing Safari brought it back to about 61 tokens/s. `./status.sh` shows reclaimable memory, swap use and web process count, and `./run.sh` warns before starting if memory is short.

## Import chats exported from the UI

    cd store && uv run chatstore import ~/Downloads/<export>.zip

Conversations that already exist are skipped, never overwritten. (Dropping the zip on the UI's import box also works.)

## Tests

    cd store && uv run pytest                        # storage, importer, workspace
    cd ui/apps/chat && npx vitest --project=unit --run tests/unit/remote-store.test.ts   # real UI code against the real store

## Known limits

- The store's `transaction()` is not atomic across calls (one person, one UI). See `remote-db.ts`.
- Pre-existing: `npm run check` reports errors in `ui/lib/demo` (missing Playwright types). Nothing in our changes.

