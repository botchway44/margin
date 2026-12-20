# Architecture map: knowledge, memory and compaction (as built today)

What Margin remembers, when each piece runs, which model runs it, where it is stored and its limits. Code is named by function, not line number: search the name.

Back to the [docs index](README.md) or [ARCHITECTURE](ARCHITECTURE.md). Reasons: [plans/memory-v2.md](plans/memory-v2.md). Checked on 2026-12-11.

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`. The store is Python (standard library only); the UI is Svelte.

## Pictures

Each picture is an OpenPencil page in `docs/diagrams/memory.fig` (see [Diagram sources](diagrams/README.md)); the Context tab picture is in `docs/diagrams/runtime.fig`. Solid boxes are built, dashed are not.

### A. What Margin remembers

[![What Margin remembers and who writes each piece](images/mem-01-layers.png)](images/mem-01-layers.svg)

Only the middle column can be wrong, because a model wrote it.

### B. One compaction, step by step

[![One compaction, step by step](images/mem-02-compaction-steps.png)](images/mem-02-compaction-steps.svg)

The two dark questions are the only decisions. The summary writer never sees tool results; only the red boxes can send text off this Mac. Code: `shouldAutoCompact`, `compactConversation`, `summarizeIntoNode` in `UI/stores/chat/index.svelte.ts`; `STORE/summarize.py`, `STORE/episodes.py`.

### C. What the model reads after a compaction

[![What the model reads after a compaction](images/mem-03-frame-after-compaction.png)](images/mem-03-frame-after-compaction.svg)

Top to bottom: system message, summary, ledger lines, manifest of stored notes, kept steps, new messages. The dashed line is where the server's cache stops helping. Code: `sliceAtLastCompaction` in `UI/utils/compaction.ts`; `COMPACTION` in `ui/lib/agent-core/src/constants/compaction.ts`.

### D. Where everything is kept

[![Where everything is kept in ~/.margin](images/mem-04-folders.png)](images/mem-04-folders.svg)

A prompt reads `me/` and one chat's folder, never another chat's. Every chat lives in a workspace: `workspaces/<ws>/chats/<chat>/`. An implicit workspace `c-<8 hex>` holds one chat. A chat not yet moved is found at its old `chats/<chat>/` until `python -m chatstore.workspaces_migrate` runs (dry run first; [workspaces](plans/workspaces.md) section 9). Code: `STORE/chatdirs.py` (the one path module).

### E. How your notes reach the prompt

[![How your notes reach the prompt](images/mem-05-notes-budget.png)](images/mem-05-notes-budget.svg)

Notes are plain files sharing 12% of the window. An ordinary chat gives one third to `me/` and two thirds to itself. A chat in a project gives a quarter to `me/`, a quarter to the project's notes (`rules.md`, `progress.md`, `notes.md`, then `notes/<folder>.md`) and half to itself. Unused share goes to the chat. Read when a chat opens and at a compaction.

Folders attached to the workspace are described beside them: path, two-level map, AGENTS/CLAUDE/README, 9,000 characters for all. A folder at `ask` is only named. Another workspace's notes and another chat's files are never read. Code: `budget_split` in `STORE/memory.py`, `NOTES_SHARE` in `STORE/limits.py` (served by `GET /api/defaults`).

### F. How the model looks back

[![How the model looks back](images/mem-06-recall-path.png)](images/mem-06-recall-path.svg)

The model follows the manifest: one line, one note, then the exact words; budget 2 notes and 1 lookup per question. `notebook_search` returns this chat's episodes; `search_chats` covers other chats.

## 1. The picture (as built today)

```
person types a message
  UI sendMessage: shouldAutoCompact? (over 70% of the window) --yes--> compactConversation
  build the request (chat.service.ts): system (notes, pins, folders, connectors)
     + frozen tool list + messages cut at the last compaction
     + fitToContext: stub old tool results once over 85%, down to 70% of that
        |                                         |
  CHAT MODEL (llama-server :8123)      COMPACTION (summarizeIntoNode)
  answers, calls tools;                  a. fold all but the last 5 steps / 3,000 tokens
  mid-run summary at 70%                 b. notes under 5,000 tokens: keep, append the new part
        |                                c. POST /api/summarize -> SUMMARY WRITER
  after each answer:                        local-small: tool results DROPPED
  NOTEBOOK sync                             claude / codex: the same
  (log + pages + FTS)                       chat-model: UI sends it, sees tool results
                                         d. POST /api/episodes: transcript, summary, ledger, node,
                                            manifest, FTS index
  next request: system + tools + [summary + ledger lines + MANIFEST] + kept steps + new messages
  look back with: notebook_*, search_chats (other chats), read_file / grep_search, output_read
```

The old `workspaces/<folder>-<hash>/NOTES.md` is only read, for a chat with no workspace yet. A scheduled job (`STORE/agent_run.py`) has its own loop and run record, not chat memory.

## 2. Piece by piece

| Piece | When | Model | Stored | Limit |
|---|---|---|---|---|
| **Auto-compaction check** | before each send | none | none | 70% by default (`compactionAuto`, `compactionAutoAt`) |
| **Cut** | at compaction | none | node `kept` field | last 5 steps that fit 3,000 tokens |
| **Summary notes** | at compaction | summary writer | node `content` | notes up to 5,000 tokens kept word for word, new part appended; above that all is summarized again (lossy) |
| **Summary writer** | at compaction | `local-small` (small Gemma, on demand, `-c 32768`, one slot, unloads after 120 s idle); `chat-model`; `claude` or `codex` via their CLIs (text leaves the Mac) | none | input 24,000 tokens (local), 150,000 (Claude), 100,000 (Codex); output fixed 4,096 |
| **What the writer sees** | at compaction | same | none | only system, user and assistant text. Tool messages, and assistant messages that only call tools, are dropped; old tool results first stubbed (`fitForSummary`) |
| **Actions ledger** | at compaction, same store call as the episode | none (code) | `episodes/ledger-NN.jsonl` and `.md`; public outputs a line points at copied to `episodes/outputs/<id>.txt` | one entry per tool call; frame shows newest 20 lines, ~800 tokens (ceiling 2.5k); a private tool leaves its name only; copies up to 1 MB each, 100 MB per chat |
| **Frame shown to the model** | each request after a compaction | none | built in memory from the node | node text, then ledger lines, then manifest (at most 24 lines, ~1.2k tokens). A compaction saved before the tree keeps the old "episodes" hint. |
| **Summary tree** | at compaction by code; the model improves the node later in the background, only while the chat model is idle | node facts and title: small local model (`claude`/`codex` only if chosen); rest is code | `episodes/node-NN.json` and `.md`, `group-NN.*`, `tree.json` (derived, rebuildable); `manifest` on the node | node page 12,000 characters; at most 12 facts, each with a quote found in the transcript; depth 2 (groups of 8 once over 24 notes); 2 notes and 1 exact-words lookup per question |
| **Episodes** | at compaction, not waited for | none | `episodes/episode-NN.transcript.md` (word for word) and `.summary.md` | message cut at 100,000 characters, file at 5 MB, index reads 60,000; one line per tool call (arguments cut at 300 characters, private ones masked); private output becomes a mark |
| **Episode search** | when the model asks | none | `~/.margin/index/episodes.sqlite` (FTS5, derived) | top 8 |
| **Claude merge** | after compaction 2, only if the setting is on | Claude via `claude -p` (text leaves the Mac) | `episodes/consolidated.md` | reads up to 300,000 characters |
| **Mid-run compaction** | before each model call in one long run, at 70% | summary writer | page memory plus a saved copy on the chat record (`midRun`), taken back only when a run is continued | keeps newest 20% of the window, at most 8,000 tokens; replaces the older part in that request only |
| **Request trimming** | every request | none | page memory (`stubbedBefore`, at most 2,000 keys) | request kept under 85% (`REQUEST_LIMIT`): old tool results become a stub, down to 70% of that (`TRIM_TARGET`); newest 2 stay |
| **Post-compaction pre-encode** | right after a compaction | chat model (prefill only) | server KV cache | skipped when slots are busy; then the next send pays the re-read |
| **Pins** | in the system message; a change between compactions rides on the next user message (`pinDelta`); block rebuilt only at a new chat and a compaction | none | chat folder `pins.jsonl` (`STORE/pins.py`), the only source, via `/api/pins` | 30 pins, 500 characters each, 6,000 in all |
| **Notes: `me/` plus one chat** | when a chat opens; again at a new chat and each compaction | none (person edits; model may edit with file tools) | `~/.margin/me/{rules,progress,notes}.md` and the chat folder's `{rules,progress,notes}.md`. The old `memory/` pair was copied into `me/` once and kept. | at most 12% of the window, split as in E; a file over its share is cut with "Tidy it now" and a full copy goes to `history/` |
| **Project notes** | at chat start and each compaction, in that project's chats only | none (assistant edits `notes.md`; "Keep for this project" appends a pin) | `workspaces/<ws>/notes.md`, `notes/<folder>.md`, `history/` (copy at each compaction) | the workspace's share of the 12% |
| **Notebook** | after each answer | none for the log; page summaries by the small model while the chat model is idle | `notebook/log.jsonl`, `pages/NNNN.md`, `index.md`; `index/notebook.sqlite` | message 100,000 characters; sync 200 messages |
| **Notebook tools** | when the model asks | none | reads the notebook | `notebook_index`, `notebook_search` (top 8), `notebook_read`, `notebook_resume` (6,000 characters) |
| **Long tool results** | tool returns over 6,000 characters | none | `~/.margin/outputs/<id>.txt` (public) or store memory (private, 64 entries) | model gets head and tail plus `[full text: output_read id=...]`; files go after 30 days or past 500 MB |
| **Frozen tool list** | first request of a chat | none | page memory | ~5.2k tokens; changes only on a tool-setting change or new chat; a compaction does not refresh it |
| **Run log** | on events | none | `~/.margin/logs/app-DATE.jsonl` | metadata only, 14 days |
| **Summary privacy** | always | none | none | a private tool's output becomes `PRIVATE_MARK` in the notebook and episodes. Public: the web, sandbox, Margin's notes and built-in file and shell tools. Private: accounts, signed-in browser, outside servers, `search_chats`, `read_media`. (`STORE/privacy.py`, `PUBLIC_CHAT_TOOLS` in `STORE/chat_tools.py`) |

## 3. Four things that surprise people

1. **The summary writer never sees tool results.** The UI sends them and the store drops them. What the model wrote about a result survives; the result does not. The code-built ledger carries tool facts past a compaction. Only the `chat-model` writer sees tool output.
2. **Notes are per chat, plus one folder about you.** `me/` holds what the model knows about the person; the chat folder holds that chat's rules and progress. A prompt gets those two only.
3. **The mid-run summary and stubbed tool results are saved, but only a continued run takes them back.** A new message first runs the ordinary compaction, which rewrites the messages, so the saved summary no longer matches and is dropped. On purpose ([memory-v2](plans/memory-v2.md) section 9.1).
4. **A compaction rewrites the middle of the prompt, not the start.** System message and tools stay cached; summary, kept steps and the new message are re-read. The pre-encode that would do this early is skipped when the model is busy.

## 4. Folder layout

The workspaces layout ([workspaces](plans/workspaces.md) section 4). Everything is built except `trash/`.

![Memory v2 architecture: folders, prompt, compaction tree, pins](images/memory-v2-architecture.png)

Source: `diagrams/memory-v2.fig` (see [Diagram sources](diagrams/README.md)).

```
~/.margin/
  me/                         GLOBAL: what the model knows about the PERSON
    ME.md                     short index, made by code
    rules.md  progress.md     how to work with this person; their level
    notes.md                  lines about the person, written by "Learn from my chats"
                              (Undo copies in me/history/consolidate/) and by "Keep for all chats"
    jobs/<job>/               jobs that belong to no chat (built-in, from a task, chat deleted)
  workspaces/<ws>/            ONE WORKSPACE: workspace.json, folders.json, WORKSPACE.md; a project also notes.md, notes/, history/
                              <ws> is c-<8 hex> for the implicit workspace of a chat, or a readable name for a project
    chats/<chat>/             ONE FOLDER PER CHAT
      CHAT.md                 short index, made by code
      rules.md  progress.md   how THIS chat behaves; where THIS chat is
      pins.jsonl  pins.older.jsonl   the chat's pins, by hand and automatic
      notebook/               log.jsonl, pages/, index.md
      episodes/               transcripts, summaries, ledger-NN, node-NN, group-NN, tree.json, outputs/
      runs/                   this chat's events and tool-run records
      work/                   files the model makes; old content goes to work/.versions/<file>/vNNNN before each write
      jobs/<job>/             SEVERAL SCHEDULED JOBS PER CHAT
        JOB.md                index written by the store; the model never writes it
        job.json              the job's record with its approval; folder name is the job id
        rules.md progress.md notes.md   the chat that made the job may write them; a run reads them as data
        work/                 files made for this job, versioned
        notebook/runs.jsonl   what each run did, told to the next run
        runs/<time>.json      run records; runs/<time>/ is a run opened as a chat
  schedule/                   store-owned records the model cannot reach (jobs.json, approver.json, ...)
  index/  cache/              derived search files; rebuilt or expired
  trash/  logs/  migrations/  deleted things (trash not built), every log, the migration's own record (plan, journal, report, chats.db.before-<plan id>; older copies kept as .1, .2 ...)

 prompt for chat X = system (principles, me/, X's folder files, pins; no job file, only a line per job of X in CHAT.md)
                   + tools + [summary + MANIFEST + last ledger lines] + kept steps + message
 on demand (file tools, only me/ and X's folder): notebook/, episodes/ nodes, transcripts, work/
 never loaded: any other chat's folder
```

| Piece | State |
|---|---|
| notebook, episodes | inside the chat folder; an old chat's folders move by rename the first time it opens, with a link left at the old path. `workspaces_migrate` moves the chat folder into its workspace. |
| scheduled job record | `parent` on the record; a job folder inside its chat or in `me/jobs/`; `jobs.json` is the live list, rebuildable from the folders; deleting a chat moves its jobs to `me/jobs/` |

## 5. Where to start when you change something

| You want to change | Start in |
|---|---|
| when a chat compacts | `UI/utils/compaction.ts`, `ui/lib/agent-core/src/constants/compaction.ts`, `shouldAutoCompact` |
| what the summary says | `COMPACTION.DEFAULT_PROMPT`, `STORE/summarize.py` |
| what the model sees after a compaction | `sliceAtLastCompaction` in `UI/utils/compaction.ts` |
| what is saved for look-back | `STORE/episodes.py`, `STORE/notebook.py` |
| what goes in the system message | `withLearningNotes` in `UI/services/chat.service.ts` |
| what is private | `STORE/privacy.py`, `STORE/chat_tools.py` |

When you change any of these, update every stale copy in code and docs in the same PR (see `AGENTS.md`).

**Quote check (summary tree facts).** A fact's quote must be in the chat, long enough, from one part, and carry the fact's content words and numbers. A standalone number (48,500) must appear in the quote as the same whole number; a name with a digit (Q1, OAuth2, v2, H264) is one token and must appear as the same whole token. A fact whose negation words differ from its quote's ("will not" written as "will") is dropped as `negation`; pins and the me/ consolidation share the check. Each model pass logs `dropped=N` with counts by reason (`quote_not_found`, `number`, `support`, `negation`, `two_parts`, `too_short`) on the `node.upgraded` line of `memory-tree.log`, plus `proposed=` and `fuzzy_would_keep=` (facts the looser candidate matcher V3 would have kept; measured only, never changes what is kept): numbers only, never text.
