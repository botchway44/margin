# margin-cli

Margin's chat agent from the command line: the same request, tools, notes, pins and compaction as the app, against a REAL chat store, so the memory benchmark (LongMemEval end to end) and regression tests run Margin's real behaviour. Plan: `docs/plans/agent-core-cli.md` (C-436). The request code is the app's own, in `@margin/agent-core` (`ui/lib/agent-core`); the loop is the harness (`ui/lib/harness`).

```
npm run build:all          # builds the core, the harness and this package; the bin is dist/bin.js (`margin-cli`)
npm test                   # unit tests (the core and the harness run from source, as in the app)
npm run test:e2e           # needs `uv`, and `llama-server` for tools.e2e.test.ts; one throwaway store per file
```

## Commands (JSON lines on stdout, one object per event)

| Command | What it does |
|---|---|
| `stack [--port N] [--model URL] [--summary-url URL] [--embedding-url URL] [--data-dir DIR] [--keep] [--background-jobs on|off]` | Starts a throwaway chat store (its own data folder and HOME, a free port) and prints its URL as JSON. Stops on SIGTERM/SIGINT. The model servers are started by the caller. `--embedding-url URL` hands the store an already-running embedding server for hybrid search (the store's `--embedding-url`; the live ports are refused like `--model` and `--summary-url`); `MARGIN_SEARCH=hybrid` in the environment reaches the store, which inherits it. `--background-jobs off` starts the store with `--no-background-jobs` (env `MARGIN_BACKGROUND_JOBS=off`). It skips exactly three jobs: page summaries, tree-node upgrades and the model pin observer never wait for an idle model and never call one (the observer logs `observer.skip reason=background-off`); the rule-based automatic pins still run. It does not cover the scheduler (the when-idle "Learn from my chats" job, Catch me up and approved agent jobs, which run against the store's `--agent-url`) or the model health probe: those are separate (the scheduler is turned off with the store flag `--no-schedule`). Default `on`, as the app. The store inherits the environment, so `MARGIN_BACKGROUND_JOBS=off` set in the environment turns the jobs off even with `--background-jobs on`; the stack's info event still prints the `backgroundJobs` value that was asked for (`on`), not the environment's. Use it with no `--model` for a fast, deterministic store. Only this store gives margin-cli its page token. `--data-dir DIR` uses DIR as the data folder: a folder that is not there or is empty is made, a folder a previous margin-cli made (it holds a `.margin-cli-data` marker) is reused when no store holds it, and anything else is refused (a live folder, or a non-empty folder with no marker, even with `--keep`). `--keep` leaves the data folder in place after the stop (the HOME is still removed). Without it, a data folder the stack made itself is removed at the stop, but a folder that was already there (one a `--keep` run kept, and fed) is only reused and is left in place. Nothing is left in the temp folder either way. |
| `snapshot --data-dir SRC --to DST` | A copy of a STOPPED store's data folder, so one fed store can serve many runs: each starts its own `stack --data-dir` on its own copy. Stops nothing and refuses while a store holds SRC (the pid the store recorded is alive, or a process has `chats.db` open). The copy is checked and made whole: its SQLite files are opened (SQLite replays the log a killed store left), `PRAGMA wal_checkpoint(TRUNCATE)` and `integrity_check` run on the COPY, and the `-wal` and `-shm` files are dropped. SRC is never opened. Refuses a SRC with no marker, a live folder, and a DST that is not empty. Chat text written during the feed (the "Set working directory to ..." note, notebook lines) names the folder the chat was fed in; every copy holds the same text. |
| `seed --store URL --file chats.jsonl` | Writes chats and messages with the timestamps given, parent/child links and `currNode`. One chat per line: `{"id","name"?,"workspace"?,"createdAt"?,"messages":[{"role","content","timestamp"}]}`. A chat with no name is named from its first message. `workspace` puts chats in one project (the store gives every loose chat a workspace of its own, and `search_chats` only looks inside the asking chat's workspace). |
| `ingest --store URL --conv ID --file turns.jsonl --window N [--threshold T] [--preserve-steps N] [--preserve-tokens N] [--name TEXT] [--workspace NAME]` | Replays a chat turn by turn with NO chat model: before each user turn the app's auto-compaction check, the summary through `/api/summarize`, then the user and assistant text from the file, then the after-reply hooks (notebook sync, `POST /api/pins/observe`). **The app never takes this path** (its assistant text always comes from the model), so every event of it says `"feed":"ingest"`. |
| `ask --store URL --model URL --conv ID --question TEXT [...]` | One user turn through the harness loop with the tools below. Flags: `--window N` (default: the model server's `/props`), `--threshold T`, `--date D` (what `get_datetime` answers), `--folder DIR` / `--no-cwd` (the current folder), `--tools files-write`, `--no-search-chats`, `--settings FILE`, `--max-turns N`, `--dump-requests DIR`, `--model-name NAME`, `--workspace NAME`. |
| `consolidate --store URL --approved` | The `me/` consolidation (the scheduled "Learn from my chats" job). The app runs it once a day and only after the person approved it; this refuses without `--approved` AND when the store does not report the job as approved (the store checks its own signature). The job is looked up in the store, not named here. The benchmark does not use it. |

`--workspace NAME` (on `ask` and `ingest`): a NEW chat lands in the project NAME (made on first use, found by name after that, so a feed of many calls shares one project and `search_chats` finds across it). It applies only to a chat that does not exist yet; an existing chat stays where it is. The chat's folder is made inside the project. The flag is in the `run_start` flags.

A new chat is made as the app makes one: a folder of its own, the root message, the person's own system message when the settings have one, the working-directory note ("Set working directory to ...") and a name from the first message.

## The working folders

Two folders are open to the file tools with NO prompt (reads, and writes with `--tools files-write`):

1. **The chat's own folder** in the store's data folder (`<chat folder>/work`, what the app gives every chat). Relative paths, `x-tool-cwd` and the "Set working directory to ..." note use it. For margin-cli that is the throwaway store's folder, never `~/.margin`.
2. **The current folder**: the folder margin-cli was started in, like opening a folder in the app ("it can access the current folder"). `--folder DIR` replaces it with DIR. **`--no-cwd` removes it completely**, so the model can only reach the chat's own folder (the experiment must not know your files): the benchmark passes it.

`run_start` prints `folders: {chat: {path, source: "chat-folder"}, current: {path|null, source: "flag"|"cwd"|"none"}}`. A path outside both is refused (the app would show a card; nobody is here) with `Not available in margin-cli: read_file outside the chat's folder needs approvals, ...`; the store's folder guard still judges every call. Refused as the current folder: the home folder, the filesystem root, a live folder (`~/.margin`, `~/.llama-ui-lab`, the app's support folders), a folder that holds one, and the throwaway store's own data folder.

## Tools (52 in the app)

| | Tools |
|---|---|
| **v1: offered** (10) | `read_file`, `grep_search`, `file_glob_search` (llama-server `POST /tools`), `notebook_index`, `notebook_read`, `notebook_resume`, `notebook_search`, `output_read`, `search_chats`, `get_datetime` |
| **opt-in: `--tools files-write`** (2) | `write_file`, `edit_file`: through the same llama-server call, only inside the working folder (outside: refused), after the private-path block, the live-folder block and the store folder guard |
| **refused** (40) | `exec_shell_command`, `get_info`, `web_fetch`, `web_search`, `read_media`, `run_javascript`, `board_show`, `browser_*` (20), `sandbox_check`, `sandbox_reset`, `sandbox_run`, `schedule_create/delete/list/results/run/update`, `task_add/delete/list/update` |

A refused tool is never offered to the model. If the model calls one anyway, the harness answers "unknown tool" and `rewriteUnknownToolResults` (`src/tools/refusal.ts`) turns that into the shared sentence (`refusalText` and `needFor` come from `@margin/agent-core`; margin-cli does not yet route calls through the core's `ToolRegistry`, which refuses a tool whose page or desktop port is missing the same way). The model reads `Not available in margin-cli: <tool> needs <approvals | the browser | the board | a connector | the page | the desktop app | a tool group this run did not switch on>, which this headless run does not have. Answer from what you can read, or say you cannot.` `--tools` with anything but `v1` and `files-write` exits 2 with the same words. `web_*` is refused on purpose: the benchmark must not reach the internet. `search_chats` is on (the owner's v1 list) although the app switches it off for a chat made from the page; `--no-search-chats` turns it off. `run_start` lists the tools offered.

Every file call passes, in the app's order: the live-folder block (the owner's own Margin data is never reachable), the store's private-path block, the loop guard, the write confinement, the store's folder guard, the memory budget.

`output_read` reads `POST /api/outputs/read`. The app applies the digest (`store/src/chatstore/digest.py`: head, tail and `[full text: output_read id=...]`) only inside tools the STORE runs (`web_fetch`, `web_search`, Google, the Python agent), never to `read_file`, the notebook or `search_chats`; margin-cli has none of those tools, so no v1 result carries such an id today. The tool is offered because the app always offers it.

## Events

`run_start` (versions, flags, store build, model, the working folder and its source, the tools offered, the window and its source, `notCovered`), `request` (sha256 of the body with its keys sorted, estimated tokens, message and tool counts, the dump file), `tool_call`, `tool_result` (chars, isError, refused), `compaction` (`kind` `auto` or `midrun`, tokens before and after, summary chars, episode), `compaction_failed`, `pins`, `answer` (text, `promptN`, `predictedN`, ms), `run_end` (turns, tool calls, exit, `compactionFailed`), `info`. `--dump-requests DIR` writes every body as `request-NNN.json`.

## Compaction

Automatic, as the app does it: the saved `compactionAuto`, `compactionAutoAt`, `compactionPreservedSteps`, `compactionPreservedTokens` and `compactionPrompt` settings are read from the store (`Margin.config`), `--threshold`, `--preserve-steps` and `--preserve-tokens` override. Before a send, and inside a run (a tool loop that fills the window: `kind":"midrun"`, the older part of the run is summarized in that request only). A summary that fails or comes back empty rolls back and the run goes on, as in the app, but it is an explicit `compaction_failed` event, `run_end.compactionFailed` counts it and the exit status is 5.

## Exit codes

0 done, 1 failed (the store or the model did not answer, the run ended with an error), 2 usage (also `--tools` asking for more than is available), 4 refused (a live port, folder or store; consolidation without approval), 5 finished but a compaction failed.

## Safety

A path is judged by where the disk really leads it (links followed at every step, the real case of each name: this Mac ignores case), for every file-tool path and every folder or dump flag, before the live-folder, home, root and data-folder checks. A link in the current folder that points into a live folder is refused; the store's "ask" is never overridden by a path that only looks inside the current folder. `stack --port N` fails when something already listens on N. `compactionUseSummaryModel: false` is ignored and said so (`setting_ignored`).

Never the live ports 8123, 8124, 6026, 8888 or the live folders. Every command first asks the store for its page token, which only a store started by `margin-cli stack` gives; a live store (or a tunnel to it) is never written to. `--repo` must be a git worktree, not a main clone.

## What the parity test holds it to, and what it does not

`tests/e2e/parity.e2e.test.ts` compares what the model server RECEIVED with B1's recording of the real app (`desktop/test/golden/requests/*.json`) for a new chat, a tool round, pins with a delta, and a compaction; `tests/unit/unit-goldens.test.ts` does the same for the app's unit goldens (me/ notes, reasoning left out or kept, the compaction frame, the window trim). Both sides go through the app's own normaliser, byte for byte; the only allowed differences are written in `tests/helpers/golden.ts` (T1 the tool subset, T2 the connector notes).

**Not covered** (also in every `run_start`): pre-encode requests, title requests to the model, images and attachments, custom JSON beyond the `customJson` setting, MCP / browser / board / connector / computer-control tools, a summary written by the chat model (`compactionUseSummaryModel` off), a mid-run summary saved for a reload, the connector notes in the system message, and the tool results the app trimmed to fit the window and remembers for the next run (margin-cli starts a fresh process per `ask`, so a second `ask` in the same chat may differ in those bytes; chosen: documented, not ported). A `--model` URL that tunnels to the live model server (8123) cannot be told from any other URL: only the live port numbers are refused. Not ported: nothing of the app's pin-line UI.
