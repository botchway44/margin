# Architecture map: knowledge, memory and compaction (as built today)

A map for people and for AI agents. It shows what Margin remembers, when each piece runs, which model runs it, where it is stored and what limits it. Code is named by function, not by line number, because lines move. Search the name.

Back to the [docs index](README.md) or [ARCHITECTURE](ARCHITECTURE.md). Reasons are in [plans/memory-v2.md](plans/memory-v2.md). Checked on 2026-12-11.

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`. The store is Python (standard library only) and the UI is Svelte, in the browser or the Electron window.

## Pictures

Six pictures, then the table. Every picture is an OpenPencil page in `docs/diagrams/memory.fig` (see [Diagram sources](diagrams/README.md)); the Context tab picture is in `docs/diagrams/runtime.fig`. Solid boxes are built. Dashed boxes are not.

### A. What Margin remembers

[![What Margin remembers and who writes each piece](images/mem-01-layers.png)](images/mem-01-layers.svg)

Only the middle column can be wrong, because a model wrote it.

Code: the rows of the table in section 2.

### B. One compaction, step by step

[![One compaction, step by step](images/mem-02-compaction-steps.png)](images/mem-02-compaction-steps.svg)

Follow the terracotta path. The two dark questions are the only decisions. The summary writer never sees tool results, and only the red boxes can send text off this Mac.

Code: `shouldAutoCompact`, `compactConversation`, `summarizeIntoNode` in `UI/stores/chat/index.svelte.ts`; `STORE/summarize.py`, `STORE/episodes.py`.

### C. What the model reads after a compaction

[![What the model reads after a compaction](images/mem-03-frame-after-compaction.png)](images/mem-03-frame-after-compaction.svg)

Read it top to bottom as the request: system message, summary, ledger lines, the manifest of stored notes, kept steps, new messages. The dashed line is where the server's cache stops helping. The right column is each block's size limit.

Code: `sliceAtLastCompaction`, `manifestSection`, `ledgerSection` in `UI/utils/compaction.ts`, `COMPACTION` in `ui/lib/agent-core/src/constants/compaction.ts`, `tail_text` in `STORE/ledger.py`, `withLearningNotes` in `UI/services/chat.service.ts`.

### D. Where everything is kept

[![Where everything is kept in ~/.margin](images/mem-04-folders.png)](images/mem-04-folders.svg)

A prompt reads `me/` and one chat's folder, never another chat's. Every chat lives in a workspace: its folder is `workspaces/<ws>/chats/<chat>/`. An implicit workspace `c-<8 hex>` holds one chat. A chat not yet moved is found at its old `chats/<chat>/` until `python -m chatstore.workspaces_migrate` runs (dry run first; [workspaces](plans/workspaces.md) section 9).

Code: `STORE/chatdirs.py` (`ChatDirs`, the one path module; `migrate_chat`, `ensure_me`, `allowed_for`), `STORE/workspaces.py`, `STORE/workspaces_migrate.py`, `write_indexes` in `STORE/memory.py`.

### E. How your notes reach the prompt

[![How your notes reach the prompt](images/mem-05-notes-budget.png)](images/mem-05-notes-budget.svg)

The notes are plain files that share 12% of the window. An ordinary chat gives one third to `me/` and two thirds to itself. A chat in a project gives a quarter to `me/`, a quarter to the project's notes (`rules.md`, `progress.md`, `notes.md`, then `notes/<folder>.md`) and half to itself. What `me/` or the project does not use goes to the chat. The notes are read when a chat opens and again at a compaction.

The folders attached to the chat's workspace are described beside them: path, two-level map, AGENTS/CLAUDE/README, 9,000 characters for all. A folder at `ask` is only named. Another workspace's notes and another chat's files are never read.

Code: `load_memory_parts`, `budget_split` in `STORE/memory.py`, `STORE/memory_scopes.py`, `STORE/memory_folders.py`, `NOTES_SHARE` in `STORE/limits.py` (served by `GET /api/defaults`), `ensureLearningMemory` and `refreshChatMemory` in `UI/services/learning-memory.ts`.

### F. How the model looks back

[![How the model looks back](images/mem-06-recall-path.png)](images/mem-06-recall-path.svg)

The model follows the manifest first: one line, one note, then the exact words, with a budget of 2 notes and 1 lookup per question. `notebook_search` returns this chat's episodes. `search_chats` is for the other chats.

Code: `UI/utils/notebook-tool.ts`, `search_episodes` in `STORE/episodes.py`, `UI/services/search-chats.service.ts`, `STORE/fts_chats.py`, `UI/utils/output-tool.ts`.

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

Outside the chat loop: notes, tool outputs and the run log are rows in section 2. The old `workspaces/<folder>-<hash>/NOTES.md` is only read, for a chat with no workspace yet. A scheduled job (`STORE/agent_run.py`) has its own loop and run record, not chat memory.

## 2. Piece by piece

| Piece | When it runs | Model | Stored where | Limit | Code |
|---|---|---|---|---|---|
| **Auto-compaction check** | before each send | none (estimate) | none | 70% by default; the settings are `compactionAuto` and `compactionAutoAt` | `shouldAutoCompact`, `COMPACTION.AUTO_THRESHOLD` |
| **Cut** | at compaction | none | the node's `kept` field | the last 5 steps that fit 3,000 tokens | `preserveWithinBudget`, `compactionCut` in `UI/utils/compaction.ts` |
| **Summary notes** | at compaction | summary writer | the compaction node's `content` | notes up to 5,000 tokens are kept word for word and the new part appended; above that everything is summarized again (lossy) | `appendNotes`, `canAppendNotes`, `summarizeIntoNode` |
| **Summary writer** | at compaction | `local-small` (a small Gemma, loaded on demand, `-c 32768`, one slot, unloads after 120 s idle); `chat-model`; `claude` or `codex` through their CLIs (text leaves the Mac) | none | input 24,000 tokens (local), 150,000 (Claude), 100,000 (Codex); output fixed at 4,096 | `STORE/summarize.py`, `STORE/providers.py`, `STORE/ondemand.py` |
| **What the writer sees** | at compaction | same | none | only system, user and assistant text. Tool messages, and assistant messages that only call tools, are dropped. Old tool results are first stubbed by `fitForSummary`. | `_ask` in `STORE/summarize.py`, `STORE/providers.py` |
| **Actions ledger** | at compaction, in the same store call as the episode | none (code) | `episodes/ledger-NN.jsonl` and `.md`; public outputs a line points at are copied to `episodes/outputs/<id>.txt`; the newest lines sit on the node (`ledger`) | one entry per tool call; the frame shows the newest 20 lines, about 800 tokens (ceiling 2.5k); a private tool leaves its name only; copies up to 1 MB each, 100 MB per chat | `STORE/ledger.py`, `STORE/ledger_digest.py`, `STORE/episodes.py`, `STORE/digest.py`, `UI/services/episodes.ts` |
| **Frame shown to the model** | each request after a compaction | none | built in memory from the node | the node's text, then the ledger lines, then the manifest (at most 24 lines, about 1.2k tokens). A compaction saved before the tree keeps the old "episodes" hint. | `sliceAtLastCompaction`, `manifestSection`, `ledgerSection` |
| **Summary tree** | at compaction by code; the model improves the node later, in the background, only while the chat model is idle | the node's facts and title: the small local model (`claude` or `codex` only if chosen); the rest is code | `episodes/node-NN.json` and `.md`, `group-NN.*`, `tree.json` (derived, can be rebuilt); the manifest on the node (`manifest`) | a node page 12,000 characters; at most 12 facts, each with a quote found in the transcript; depth 2 (groups of 8 once there are more than 24 notes); 2 notes and 1 exact-words lookup per question | `STORE/memory_tree.py`, `tree_{nodes,facts,render,routes,upgrade}.py`, `node_writer.py`, `UI/utils/memory-budget.ts` |
| **Episodes** | at compaction, not waited for | none | `episodes/episode-NN.transcript.md` (word for word) and `.summary.md` | a message is cut at 100,000 characters, a file at 5 MB, the index reads 60,000; one line per tool call (arguments cut at 300 characters, private ones masked); private output becomes a mark | `UI/services/episodes.ts`, `STORE/episodes.py` |
| **Episode search** | when the model asks | none | `~/.margin/index/episodes.sqlite` (FTS5, derived) | top 8 | `search_episodes`, `STORE/fts_files.py`; the notebook search route returns this chat's episode hits |
| **Claude merge** | after compaction 2, only if the setting is on | Claude through `claude -p` (text leaves the Mac) | `episodes/consolidated.md` | reads up to 300,000 characters | `STORE/consolidate.py`, `UI/services/episode-merge.ts` |
| **Mid-run compaction** | before each model call inside one long run, at 70% | summary writer | page memory plus a saved copy on the chat record (`midRun`), taken back only when a run is continued | keeps the newest 20% of the window, at most 8,000 tokens; replaces the older part in that request only | `UI/utils/midrun-compaction.ts`, `midrun-record.ts`, `UI/services/midrun-persist.ts`, `takeBackSavedState` in `UI/stores/agentic/index.svelte.ts` |
| **Request trimming** | every request | none | page memory only (`stubbedBefore`, at most 2,000 keys; also saved with `midRun`) | the request is kept under 85% (`REQUEST_LIMIT`): old tool results become a stub, down to 70% of that (`TRIM_TARGET`); the newest 2 stay | `fitToContext` in `UI/utils/context-fit.ts`, called from `UI/services/chat.service.ts` |
| **Post-compaction pre-encode** | right after a compaction | chat model (prefill only) | the server's KV cache | skipped when the slots are busy; then the next send pays the re-read | `triggerCompactionPreEncode` |
| **Pins** | held in the system message; a change between compactions rides on the next user message (`pinDelta`) | the block is rebuilt only at a new chat and at a compaction | the chat folder's `pins.jsonl` (`STORE/pins.py`); the only source, read and changed through `/api/pins` | 30 pins, 500 characters each, 6,000 in all | `UI/services/pins.service.ts`, `UI/utils/pins-block.ts`, `withLearningNotes` |
| **Notes: `me/` plus one chat** | when a chat opens; again at a new chat and at each compaction | none (the person edits the files; the model may edit them with file tools) | `~/.margin/me/{rules,progress,notes}.md` and the chat folder's `{rules,progress,notes}.md`. The old `memory/` pair was copied into `me/` once and kept. | at most 12% of the window, split as in picture E; a file over its share is cut with "Tidy it now" and a full copy goes to `history/` | `STORE/chatdirs.py`, `STORE/memory.py`, `STORE/limits.py`, `UI/services/learning-memory.ts` |
| **Project notes** | at chat start and at each compaction, in chats of that project only | none (the assistant edits `notes.md`; "Keep for this project" appends a pin) | `workspaces/<ws>/notes.md`, `notes/<folder>.md`, `history/` (a copy at each compaction) | the workspace's share of the 12% | `STORE/workspace_notes.py`, `STORE/pins_keep.py` |
| **Notebook** | after each answer | none for the log; page summaries by the small model while the chat model is idle | `notebook/log.jsonl`, `pages/NNNN.md`, `index.md`; search in `index/notebook.sqlite` | a message 100,000 characters; a sync 200 messages | `STORE/notebook.py`, `UI/services/notebook.service.ts` |
| **Notebook tools** | when the model asks | none | reads the notebook | `notebook_index`, `notebook_search` (top 8), `notebook_read`, `notebook_resume` (6,000 characters) | `UI/utils/notebook-tool.ts`, `STORE/notebook_resume.py` |
| **Long tool results** | when a tool returns over 6,000 characters | none | `~/.margin/outputs/<id>.txt` (public) or store memory (private, 64 entries) | the model gets head and tail plus `[full text: output_read id=...]`; files go after 30 days or past 500 MB | `STORE/digest.py`, `UI/utils/output-tool.ts` |
| **Frozen tool list** | first request of a chat | none | page memory (`FrozenToolLists`) | about 5.2k tokens; changes only on a tool-setting change or a new chat. A compaction does not refresh it. | `UI/utils/frozen-tools.ts`, label `NEW_TOOLS_READY_LABEL` |
| **Run log** | on events | none | `~/.margin/logs/app-DATE.jsonl` | metadata only, 14 days | `STORE/runlog.py` |
| **Summary privacy** | always | none | none | a private tool's output becomes `PRIVATE_MARK` in the notebook and episodes. Public: the web, the sandbox, Margin's notes and the built-in file and shell tools. Private: accounts, the signed-in browser, outside servers, `search_chats`, `read_media`. | `STORE/privacy.py`, `PUBLIC_CHAT_TOOLS` in `STORE/chat_tools.py` |

## 3. Four things that surprise people

1. **The summary writer never sees tool results.** The UI sends them and the store drops them. What the model wrote about a tool result survives; the result does not. The ledger, built by code, is what carries tool facts past a compaction. Only the `chat-model` writer sees tool output.
2. **Notes are per chat, plus one folder about you.** `me/` holds what the model knows about the person. The chat folder holds that chat's own rules and progress. A prompt gets those two and nothing else.
3. **The mid-run summary and the stubbed tool results are saved, but only a continued run takes them back.** A new message first runs the ordinary compaction, which rewrites the messages, so the saved summary no longer matches and is dropped. That is on purpose ([memory-v2](plans/memory-v2.md) section 9.1).
4. **A compaction rewrites the middle of the prompt, not the start.** The system message and tools stay cached. The summary, the kept steps and the new message are re-read. The pre-encode that would do this early is skipped when the model is busy.

## 4. Folder layout

The tree below is the workspaces layout ([workspaces](plans/workspaces.md) section 4). Everything in it is built except `trash/`.

![Memory v2 architecture: folders, prompt, compaction tree, pins](images/memory-v2-architecture.png)

Source: `diagrams/memory-v2.fig` (see [Diagram sources](diagrams/README.md)).

```
~/.margin/
  me/                         GLOBAL: what the model knows about the PERSON
    ME.md                     short index, made by code
    rules.md  progress.md     how to work with this person; their level (were memory/rules.md, progress.md)
    notes.md                  general lines about the person, written by the "Learn from my chats" job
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
      work/                   files the model makes; the old content goes to work/.versions/<file>/vNNNN before each write
      jobs/<job>/             SEVERAL SCHEDULED JOBS PER CHAT
        JOB.md                index written by the store; the model never writes it
        job.json              the job's own record with its approval; the folder name is the job id
        rules.md progress.md notes.md   the chat that made the job may write them; a run reads them as data
        work/                 files made for this job, versioned
        notebook/runs.jsonl   what each run did, told to the next run
        runs/<time>.json      run records; runs/<time>/ is a run opened as a chat
  schedule/                   store-owned records the model cannot reach (jobs.json, approver.json, ...)
  index/  cache/              derived search files; a cache, rebuilt or expired
  trash/  logs/  migrations/  deleted things (trash not built), every log, the migration's own record (plan, journal, report, chats.db.before-<plan id>; older copies of the same id are kept beside it as .1, .2 ...)

 prompt for chat X = system (principles, me/, X's folder files, pins; no job file, only a line per job of X in CHAT.md)
                   + tools + [summary + MANIFEST + last ledger lines] + kept steps + message
 on demand (file tools, only me/ and X's folder): notebook/, episodes/ nodes, transcripts, work/
 never loaded: any other chat's folder
```

| Piece | State |
|---|---|
| rules, progress | per chat folder plus the global `me/` pair, loaded when a chat opens |
| notebook, episodes | inside the chat folder; an old chat's folders move by rename the first time it opens, with a link left at the old path. `workspaces_migrate` moves the chat folder into its workspace. |
| scheduled job record | `parent` on the record; a job folder inside its chat or in `me/jobs/`; `jobs.json` is the live list and can be rebuilt from the folders; deleting a chat moves its jobs to `me/jobs/` |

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

**Quote check (summary tree facts).** A fact's quote must be in the chat, long enough, from one part, and carry the fact's content words and numbers. A standalone number (48,500) must be in the quote as the same whole number; a name with a digit (Q1, OAuth2, v2, H264) is one token and must be in the quote as the same whole token. Each model pass logs `dropped=N` plus counts by reason (`quote_not_found`, `number`, `support`, `negation`, `two_parts`, `too_short`) on the `node.upgraded` line of `memory-tree.log`, together with `proposed=` (facts the model wrote) and `fuzzy_would_keep=` (dropped facts the candidate looser matcher V3 would have kept; measured only, it never changes what is kept), numbers only, never the text. A fact whose negation words differ from its quote's ("will not" written as "will") is dropped as `negation`; pins and the me/ consolidation share the same check.
