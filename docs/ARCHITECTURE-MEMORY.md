# Architecture map: knowledge, memory and compaction (as built today)

A map for people and for AI agents. It shows what Margin remembers, when each piece runs, which model runs it, where it is stored and what limits it. Every row has a `file:line` so you can jump to the code. Lines move: if one is off, search for the function name next to it.

Back to the [docs index](README.md) or [ARCHITECTURE](ARCHITECTURE.md). The proposed next version is in [plans/memory-v2.md](plans/memory-v2.md). The table was verified on `origin/main` at 9415a53 and the pictures below on ed35188c (2026-12-10).

Paths: `UI/` = `ui/apps/chat/src/lib/`, `STORE/` = `store/src/chatstore/`. The store is Python (standard library only) and the UI is Svelte, in the browser or the Electron window.

## Pictures

Six pictures, then the full table. Solid boxes are built and merged. Dashed boxes are planned and are not built: live notes are replaced by automatic pins ([pins](plans/pins.md)); the pins store (`chats/<chat>/pins.jsonl`, slice P1) is built, the automatic code rules are built (P4: `autopins.py`, after each reply; and so is the small-model observer, P7: `pin_observer.py`, only when the code rules found nothing and the chat model is idle). The pins block from the store and the pin change on the next message (P2) are built, and so is managing pins on the Memory page (P5: list, pin page, edit, older pins, `PATCH /api/pins`). The tree of summaries (slice 4), job folders (3c) and the Memory page (slice 5) are built and drawn as built. Every picture is an OpenPencil page in `docs/diagrams/memory.fig` (see [Diagram sources](diagrams/README.md)); the Context tab picture is in `docs/diagrams/runtime.fig`.

### A. What Margin remembers

[![What Margin remembers and who writes each piece](images/mem-01-layers.png)](images/mem-01-layers.svg)

Look at who writes each column. Only the middle column can be wrong, because a model wrote it. The dashed boxes vanish when the page reloads.

Where in the code: `UI/utils/compaction.ts`, `STORE/{notebook,episodes,ledger,digest,summarize,workspace_notes,pins_keep,notebook_restore,memory,consolidate}.py`, `UI/utils/pinned-facts.ts` (`/pin` checks), `UI/services/pins.service.ts` (the store client and the held pins block), `UI/utils/pins-block.ts` (the block and the `pinDelta` text), `UI/services/pins-page.service.ts` and `UI/components/app/memory/{MemoryPin,MemoryPinEdit,MemoryOlderPins}.svelte` (the Memory page's pins), `UI/utils/midrun-compaction.ts`, `UI/utils/context-fit.ts`, `UI/utils/frozen-tools.ts`.

### B. One compaction, step by step

[![One compaction, step by step](images/mem-02-compaction-steps.png)](images/mem-02-compaction-steps.svg)

Follow the terracotta path. The two dark questions are the only decisions. The summary writer never sees tool results, and only the red boxes can send text off this Mac.

Where in the code: `UI/stores/chat/index.svelte.ts` (`shouldAutoCompact`, `compactConversation`, `summarizeIntoNode`), `UI/utils/compaction.ts` (`preserveWithinBudget`), `UI/constants/compaction.constants.ts`, `STORE/summarize.py`, `STORE/providers.py`, `STORE/episodes.py`, `STORE/ledger.py`, `STORE/consolidate.py`.

### C. What the model reads after a compaction

[![What the model reads after a compaction](images/mem-03-frame-after-compaction.png)](images/mem-03-frame-after-compaction.svg)

Read it top to bottom as the request: system message, summary, ledger lines, the manifest of stored notes, kept steps, new messages. The dashed line is where the model server's cache stops helping. The right column is the size limit of each block.

Where in the code: `sliceAtLastCompaction` and `ledgerSection` in `UI/utils/compaction.ts`, `COMPACTION` in `UI/constants/compaction.constants.ts`, `tail_text` in `STORE/ledger.py`, `withLearningNotes` in `UI/services/chat.service.ts`.

### D. Where everything is kept

[![Where everything is kept in ~/.margin](images/mem-04-folders.png)](images/mem-04-folders.svg)

Solid rows exist today (including the summary tree, job folders and `pins.jsonl`). Dashed rows are planned. A prompt reads `me/` and one chat's folder, never another chat's.

**Since workspaces slice W1** every chat lives in a workspace: its folder is `workspaces/<ws>/chats/<chat>/` (an implicit workspace `c-<8 hex>` holds only the record and the one chat), and `schedule/`, `index/`, `cache/`, `trash/`, `logs/` and `migrations/` sit beside `me/`. The picture shows this layout (redrawn 2026-12-10). A chat that has not been moved yet is found at its old `chats/<chat>/` until the one-time migration is run (`python -m chatstore.workspaces_migrate`, dry run first; [workspaces](plans/workspaces.md) section 9).

Where in the code: `STORE/chatdirs.py` (`ChatDirs`, the ONE path module; `migrate_chat`, `ensure_me`, `allowed_for`), `STORE/workspaces.py` (the records and the rules run on every conversation written), `STORE/workspaces_plan.py` and `STORE/workspaces_migrate.py` (the one-time migration), `STORE/memory.py` (`write_indexes`), `STORE/notebook.py`, `STORE/episodes.py`, `STORE/fts_files.py`, `STORE/workspace_notes.py`, `STORE/digest.py`. The planned rows are in [memory-v2](plans/memory-v2.md).

### E. How your notes reach the prompt

[![How your notes reach the prompt](images/mem-05-notes-budget.png)](images/mem-05-notes-budget.svg)

The notes are plain files that share 12% of the window. An ordinary chat (an implicit workspace) gives one third to `me/` and two thirds to itself. A chat in a project gives a quarter to `me/`, a quarter to the project's notes (`rules.md`, `progress.md`, `notes.md`, then `notes/<folder>.md` of each attached folder) and half to itself; what `me/` or the project does not use goes to the chat. They are read when a chat opens and again at a compaction. The folders attached to the chat's own workspace are described beside them (path, two-level map, AGENTS/CLAUDE/README, 9,000 characters for all of them; a folder at `ask` is only named): there is no app-wide opened folder in a request any more. Another workspace's notes and another chat's files are never read. The picture shows the project split (a quarter, a quarter, a half); a plain chat's one third and two thirds are in its subtitle.

Where in the code: `load_memory_parts`, `budget_split` in `STORE/memory.py`, `STORE/memory_scopes.py` (the scopes), `STORE/memory_folders.py` (the folder description), `STORE/limits.py` (`NOTES_SHARE`, the split, the folder caps; served by `GET /api/defaults`), `GET /api/memory?conv=` in `STORE/server.py`, `ensureLearningMemory` and `refreshChatMemory` in `UI/services/learning-memory.ts`, `STORE/workspace_notes.py`, `UI/services/pins.service.ts` (the pins block is held and rebuilt with the notes).

### F. How the model looks back

[![How the model looks back](images/mem-06-recall-path.png)](images/mem-06-recall-path.svg)

The model follows the manifest first (one line, one note, then the exact words, with a budget of 2 notes and 1 lookup per question). Each tool reads one place. Note that `notebook_search` returns this chat's episodes, and `search_chats` is for the other chats.

Where in the code: `UI/utils/notebook-tool.ts`, `STORE/notebook.py`, `STORE/notebook_resume.py`, `search_episodes` in `STORE/episodes.py`, `UI/services/search-chats.service.ts`, `STORE/fts_chats.py`, `UI/utils/output-tool.ts`, `STORE/digest.py`, `STORE/privacy.py`.

Below is the original text map with a `file:line` for each row.

## 1. The picture (current: as built today)

```
                              THE PERSON TYPES A MESSAGE
                                          |
                                          v
        +---------------------------------------------------------------+
        |  UI  (stores/chat/index.svelte.ts: sendMessage)               |
        |   1. shouldAutoCompact?  est. size > 70% of window  (:1850)   |
        |        yes --> compactConversation (:334) ---------------+    |
        |   2. build the request (services/chat.service.ts)        |    |
        |        system message = principles + learning notes      |    |
        |          + folder notes + connectors + PINS (:118)       |    |
        |        + frozen tool list (utils/frozen-tools.ts)        |    |
        |        + messages cut at the last compaction (:54)       |    |
        |        + fitToContext: stub old tool results > 85% (:1011)|   |
        +--------------------------+--------------------------------+---+
                                   |                                |
                                   v                                v
                     +-----------------------+     +-------------------------------+
                     | CHAT MODEL            |     | COMPACTION (summarizeIntoNode |
                     | llama-server :8123    |     |  index.svelte.ts:1935)        |
                     | answers, calls tools  |     |  a. cut: fold all but the last|
                     |  (agentic loop;       |     |     5 steps / 3000 tokens     |
                     |  mid-run summary      |     |  b. earlier notes < 5000 tok? |
                     |  at 70%, in memory    |     |     keep word for word, add   |
                     |  only: agentic :209)  |     |     a summary of only the new |
                     +-----------+-----------+     |     part (compaction.ts:214)  |
                                 |                 |  c. POST /api/summarize       |
                                 | after each      +---------------+---------------+
                                 | answer                          |
                                 v                                 v
              +----------------------------+     +--------------------------------------+
              | NOTEBOOK (every message)   |     | SUMMARY WRITER  (STORE/server.py:1150)|
              | POST /api/notebook/sync    |     |  local-small: Gemma on demand,        |
              | log.jsonl + pages + FTS    |     |    max_tokens 4096 (summarize.py:53)  |
              | (notebook.py)              |     |    KEEPS ONLY system/user/assistant   |
              +----------------------------+     |    TEXT: TOOL RESULTS ARE DROPPED     |
                                                 |    (summarize.py:57-61)               |
                                                 |  claude / codex: same drop            |
                                                 |    (providers.py:58-68)               |
                                                 |  chat-model: UI sends it itself and   |
                                                 |    DOES see tool results              |
                                                 +------------------+-------------------+
                                                                    |
                                    summary text                    v
              +-------------------------------+--------------------------------------+
              | stored on the compaction node | POST /api/episodes (services/episodes.ts)
              | (chat DB, message type        |   chats/<chat>/episodes/episode-NN.transcript.md
              |  COMPACTION): the notes       |   chats/<chat>/episodes/episode-NN.summary.md
              | + kept = steps kept as written|   + index/episodes.sqlite (FTS5)  (episodes.py)
              +---------------+---------------+   then: refreshWorkspace, optional Claude merge
                              |
              next request    v
      +---------------------------------------------------------------+
      | model reads:  system (notes, pins) + tools                     |
      |   + [ "This conversation was compacted. Summary: ..." +        |
      |        ledger lines + MANIFEST (one line per stored note,     |
      |        "open <dir>/node-NN.md") ]  (utils/compaction.ts)      |
      |   + the kept steps + new messages                              |
      | It can look back with: notebook_* tools (they also find |
      |   this chat's episodes), search_chats (OTHER chats)   |
      |   (also searches episodes), read_file/grep_search on the       |
      |   episodes folder, output_read for long tool results           |
      +---------------------------------------------------------------+

   Outside the chat loop:
     person + chat  ~/.margin/me/ and ~/.margin/workspaces/<ws>/chats/<chat>/ {rules,progress,notes}.md  GET /api/memory?conv=, loaded when a chat opens
     project notes  ~/.margin/workspaces/<ws>/{rules,progress,notes}.md and notes/<folder>.md, in GET /api/memory?conv= for a chat of THAT project only (the old workspaces/<folder>-<hash>/NOTES.md is only READ, for a chat with no workspace yet, from its own cwd folder; no code writes a NOTES.md since W5)
     tool outputs   ~/.margin/outputs/<id>.txt (30 days, 500 MB)   private ones: store memory only
                    (a public output a ledger line points at is also copied into the chat's episodes folder: chats/<chat>/episodes/outputs/)
     run log        ~/.margin/logs/app-DATE.jsonl (metadata only, 14 days)
     scheduled jobs agent_run.py: own loop and run record, not chat memory
```

## 2. Piece by piece

| Piece | When it runs | Model | Stored where | Limit | Code |
|---|---|---|---|---|---|
| **Auto-compaction check** | before each send | none (estimate) | none | the auto-compact point, 70% by default (`AUTO_THRESHOLD` is the default; the setting is `compactionAuto` + `compactionAutoAt`, read through `utils/compaction-setting.ts`) | `UI/stores/chat/index.svelte.ts:1850`, `UI/constants/compaction.constants.ts:8`; called at `:875-883` |
| **Cut: what is folded, what is kept** | at compaction | none | the node's `kept` field | keep the last 5 steps that fit 3000 tokens | `UI/utils/compaction.ts:123` (`preserveWithinBudget`), `:151` (`compactionCut`), `:1614` (`compactionPreserve`) |
| **Summary notes (semantic memory)** | at compaction | summary writer (below) | the compaction node's `content` in the chat DB | notes up to 5000 tokens are kept word for word and the new part is appended; above that, everything is summarized again (lossy) | `UI/utils/compaction.ts:214-226`, `UI/constants/compaction.constants.ts:29`, `index.svelte.ts:1986-2107` |
| **Summary writer** | at compaction | `local-small`: a small Gemma, loaded on demand (`-c 32768`, one slot, idle unload 120 s); `chat-model`; `claude` or `codex` through their CLIs (text leaves the Mac) | none | input 24,000 tokens (local), 150,000 (claude), 100,000 (codex); output `max_tokens` fixed 4096 | `STORE/server.py:1150`, `STORE/summarize.py:52-83`, `STORE/providers.py:45-55,134`, `STORE/ondemand.py:79-88` |
| **What the writer sees** | at compaction | same | none | only roles system, user, assistant, with text. **Tool messages and assistant messages that only call tools are dropped.** Old tool results are first stubbed by `fitForSummary`. | `STORE/summarize.py:57-61`, `STORE/providers.py:58-68`, `UI/utils/context-fit.ts:169` |
| **Actions ledger** | at compaction, in the same store call as the episode | none (code only) | `chats/<chat>/episodes/ledger-NN.jsonl` and `.md`; public outputs a line points at are copied to `chats/<chat>/episodes/outputs/<id>.txt`; the newest lines are kept on the compaction node (`ledger`) | one entry per tool call; the frame shows the newest 20 lines within about 800 tokens (hard ceiling 2.5k tokens, oldest dropped first); a private tool leaves its name only; copies up to 1 MB each, 100 MB per chat | `STORE/ledger.py`, `STORE/ledger_digest.py`, `STORE/episodes.py`, `STORE/digest.py` (`output_read` falls back to the copy), `UI/services/episodes.ts` |
| **Frame shown to the model** | each request after a compaction | none | built in memory from the node | the node's text, then the ledger lines (when the node has them), then the manifest of the stored notes (one line per node or group, at most 24 lines and about 1.2k tokens; a compaction saved before the tree existed keeps the old "episodes" hint) | `UI/utils/compaction.ts:54-98`, `:8-14`, `UI/constants/compaction.constants.ts:11,22-23` |
| **Summary tree (nodes, groups, manifest)** | at compaction (by code, at once); the writer improves the node later, in the background, only while the chat model is idle | the node's facts and title: the small local model (`claude` or `codex` only if the person chose them); everything else is code | `chats/<chat>/episodes/node-NN.json` (data) and `.md` (the page the model reads), `group-NN.json/.md`, `tree.json` (derived, can be rebuilt); the manifest is kept on the compaction node (`manifest`) | a node page at most 12,000 characters; at most 12 facts, each with a quote found in the transcript (a fact without one is dropped); depth 2 (groups of 8 once there are more than 24 notes); the manifest at most 24 lines and about 1.2k tokens; the model may open 2 notes and make 1 exact-words lookup per question | `STORE/memory_tree.py`, `STORE/tree_{nodes,facts,render,routes,upgrade}.py`, `STORE/node_writer.py`, `UI/utils/compaction.ts` (`manifestSection`), `UI/utils/memory-budget.ts` |
| **Episodes (periodic memory)** | at compaction, not waited for | none | `~/.margin/chats/<chat>/episodes/episode-NN.transcript.md` (word for word) and `.summary.md` | one message is cut at 100,000 characters, one transcript file at 5 MB, the search reads the first 60,000 characters; the transcript has one line per tool call (`## assistant: called <tool> <arguments>`, arguments cut at 300 characters, a private tool's arguments masked) as well as the results; private tool output is replaced by a mark | `UI/services/episodes.ts:26`, `STORE/episodes.py:39-71`, route `STORE/server.py:233,1053` |
| **Episode search** | when the model asks | none | `~/.margin/index/episodes.sqlite` (FTS5, derived: rebuilt from the folders) | top 8 | `STORE/episodes.py:107`, `STORE/fts_files.py`, `STORE/server.py:652` (the notebook search route returns this chat's episode hits next to the pages; `search_chats` does not: it searches the other chats in `chats.db`) |
| **Claude merge of episodes** | after compaction 2+, only if the setting is on | Claude through `claude -p` (text leaves the Mac) | `chats/<chat>/episodes/consolidated.md` | reads up to 300,000 characters | `STORE/consolidate.py`, `UI/services/episode-merge.ts`, `index.svelte.ts:1918,2157` |
| **Mid-run compaction** | before each model call inside one long run, at 70% | summary writer | **page memory, plus a saved copy on the chat's record** (`midRun`: a `Map` per chat in the tab, reset when a run starts; the summary is also saved with a fingerprint of the messages it replaced, and taken back when a run is continued after a reload) | keeps the newest 20% of the window, max 8000 tokens; replaces the older part in that request only | `UI/utils/midrun-compaction.ts`, `UI/utils/midrun-record.ts`, `UI/services/midrun-persist.ts`, hooked in `UI/stores/agentic/index.svelte.ts` (`takeBackSavedState`, `midRun`, `inferenceClient`) |
| **Request trimming** | every request | none | **page memory only** (`stubbedBefore` set, max 2000 keys) | whole request kept under 85% of the window by replacing old tool results with a stub (newest 2 kept) | `UI/utils/context-fit.ts:25-155`, call `UI/services/chat.service.ts:1011` |
| **Post-compaction pre-encode** | right after a compaction | chat model (prefill only) | the server's KV cache | skipped when the model's slots are busy; then the next send pays the re-read | `UI/stores/chat/index.svelte.ts:2219-2245` |
| **Pins** | held in the system message; changes between compactions ride on the next user message (`pinDelta`) | the block is rebuilt only at a new chat and at a compaction; a pin changed in between is a short fenced note on the next user message, so the server's prompt cache holds | in the chat folder, `pins.jsonl` (`STORE/pins.py`); the chat store is the only source: the app reads and changes pins through `GET/POST /api/pins`, and the old conversation field `pinnedFacts` is moved in once on first read and never written again | 30 pins, 500 characters each, 6,000 in all | `UI/services/pins.service.ts`, `UI/utils/pins-block.ts`, injected by `withLearningNotes` in `UI/services/chat.service.ts` |
| **Learning notes: `me/` plus one chat** | when a chat opens (held for that chat), read again at a new chat and at each compaction | none (the person edits the files; the model may edit them with file tools) | `~/.margin/me/{rules,progress,notes}.md` (the person, every chat) and `~/.margin/workspaces/<ws>/chats/<chat>/{rules,progress,notes}.md` (that chat only; `chats/<chat>/` for a chat not moved yet). The old `memory/` pair was copied into `me/` once and kept as a backup. | together at most 12% of the model's window (an ordinary chat: one third `me/`, two thirds the chat; a project: a quarter `me/`, a quarter the workspace, half the chat; a file over its share is cut with "Tidy it now" and a full copy is saved in `history/`); `STORE/limits.py` | `STORE/chatdirs.py`, `STORE/memory.py`, route `GET /api/memory?conv=` in `STORE/server.py`, `UI/services/learning-memory.ts`, `UI/services/chat.service.ts` (`withLearningNotes`) |
| **Project working notes** | loaded at chat start and refreshed at each compaction, into the chats of THAT project only | none (the assistant edits `notes.md` with its file tools; Keep for this project appends a pin to it) | `~/.margin/workspaces/<ws>/notes.md`, `notes/<folder>.md`, `history/` (a copy at every compaction); before the migration a chat with no workspace reads the old `workspaces/<folder>-<hash>/NOTES.md`, read-only | the workspace's share of the 12% notes budget (a quarter in a project); the old 6000-character cap is gone ([plans/workspaces](plans/workspaces.md)) | `STORE/workspace_notes.py`, `STORE/memory.py`, `STORE/pins_keep.py` |
| **Notebook (every message)** | after each answer | none for the log; page summaries by the small model while the chat model is idle | `~/.margin/chats/<chat>/notebook/log.jsonl`, `pages/NNNN.md`, `index.md`; search in `~/.margin/index/notebook.sqlite` | one message 100,000 characters, one page read 60,000, sync 200 messages | `STORE/notebook.py:1-30,120-190`, `UI/services/notebook.service.ts:6`, `UI/stores/chat/index.svelte.ts:1336`, summaries `STORE/server.py:584` |
| **Notebook tools** | when the model asks | none | reads the notebook | `notebook_index`, `notebook_search` (FTS5 rank, top 8), `notebook_read` (a page), `notebook_resume` (max 6,000 characters) | `UI/utils/notebook-tool.ts`, `STORE/notebook.py:237`, `STORE/notebook_resume.py` |
| **Long tool results** | when a tool returns > 6000 characters | none | `~/.margin/outputs/<id>.txt` (public) or store memory (private, 64 entries) | the model gets head and tail plus `[full text: output_read id=...]`; files are deleted after 30 days or past 500 MB | `STORE/digest.py:35-161`, `UI/utils/output-tool.ts` |
| **Frozen tool list** | first request of a chat | none | page memory (`FrozenToolLists`) | about 5.2k tokens of tool text; changes only when the person changes a tool setting or starts a new chat. A compaction does **not** refresh it. | `UI/utils/frozen-tools.ts:28-77`, `UI/stores/tools.svelte.ts:365`, label `UI/constants/background-tasks.constants.ts:40` |
| **Run log** | on events | none | `~/.margin/logs/app-DATE.jsonl` | metadata only (ids, sizes, errors), 14 days | `STORE/runlog.py:1-58` |
| **Summary privacy** | always | none | none | a private tool's output becomes `PRIVATE_MARK` in the notebook and in episodes. Public: the web, the sandbox, Margin's notes and the built-in file and shell tools (`read_file`, `write_file`, `edit_file`, `file_glob_search`, `grep_search`, `exec_shell_command`, `background_task`, `get_info`). Private: accounts, the signed-in browser, outside servers, `search_chats`, `read_media` | `STORE/privacy.py:23-80` |

## 3. Four things that surprise people

1. **The summary writer never sees tool results.** The UI sends them, the store drops them (`summarize.py:57-61`). The words the model wrote about a tool result survive; the result itself does not. Only the `chat-model` writer sees tool output.
2. **Notes are per chat, plus one folder about you.** `me/` holds what the model knows about the person; `chats/<chat>/` holds that chat's own rules and progress. A prompt gets those two and nothing else (memory v2 slice 3a). The old single `memory/` pair was copied into `me/`.
3. **The mid-run summary and the stubbed tool results are saved, but only a continued run takes them back.** Both are also written to the chat's record (`midRun`, slice 8, [memory-v2](plans/memory-v2.md) section 9.1), so a reload does not forget them. They are reused when a run is continued from the stored steps (the Continue action). A new message first runs the ordinary compaction, which rewrites the messages, so the saved summary no longer matches and is dropped. That is on purpose.
4. **A compaction rewrites the middle of the prompt, not the start.** System message and tools are the start and stay cached; the summary, the kept steps and the new message are re-read. The pre-encode that would do this early is skipped when the model is busy.

## 4. Folder layout and the rest of the target (planned: [memory-v2](plans/memory-v2.md); the tree below is the workspaces layout of [workspaces](plans/workspaces.md) section 4, built in slice W1: chats live inside a workspace). Built so far: `me/`, `workspaces/<ws>/chats/<chat>/` (`chats/<chat>/` until the migration moves a chat), `notebook/`, `episodes/`, the per-chat loader and the migration (slice 3a). The summary tree (`node-NN`, `group-NN`, `tree.json`, the manifest) is built (slice 4), and so are the job folders (3c) and the versioned work files (7d). Not built: live notes (replaced by pins).

![Memory v2 target architecture: folders, prompt, compaction tree, pins](images/memory-v2-architecture.png)

Source: `diagrams/memory-v2.fig` in OpenPencil (edit it, then export the PNG and SVG with the same name to `images/`; see [Diagram sources](diagrams/README.md)).

The unit is the **folder**. One folder per chat, one per scheduled job, and one global folder for what the model learns about the person. All have the same shape. A prompt gets the global folder plus the current chat's folder, never another chat's.

```
~/.margin/
  me/                         GLOBAL: what the model knows about the PERSON
    ME.md                     short index, made by code
    rules.md                  how to work with this person (was memory/rules.md)
    progress.md               the person's level and history (was memory/progress.md)
    notes.md                   general lines about the person, written by the scheduled "Learn from my chats" job
                              (built, 7c): it appends here and keeps Undo copies in me/history/consolidate/
    notebook/ episodes/ runs/ same sub-folders as a chat, for the app-wide record
    jobs/<job>/               jobs that belong to no chat (built-in, from a task, chat deleted); built (3c)
  workspaces/<ws>/            ONE WORKSPACE (built, W1): workspace.json, folders.json, WORKSPACE.md; a project also notes.md, notes/, history/
                              <ws> is c-<8 hex> for the implicit workspace of a chat, or a readable name for a project (cs329z)
    chats/<chat>/             ONE FOLDER PER CHAT (it was chats/<chat>/ at the top before W1; the migration moves it)
    CHAT.md                   short index, made by code: what is here, how to open it
    rules.md                  how THIS chat behaves (level, tone, format)
    progress.md               where THIS chat is (maths grade 6, lesson 4)
    pins.jsonl  pins.older.jsonl   the chat's pins (hand, and automatic ones made by code rules after each reply, P4); replaces the planned live notes (plans/pins.md)
    notebook/                 log.jsonl, pages/, index.md        (was notebooks/<chat>)
    episodes/                 transcripts, summaries, ledger-NN, node-NN, group-NN,
                              tree.json, outputs/                (was episodes/<chat>)
    runs/                     this chat's events and tool-run records
    work/                     files the model generates; before each write the store keeps the old content in work/.versions/<file>/vNNNN (memory-v2 7d, versions.py)
    jobs/<job>/               SEVERAL SCHEDULED JOBS PER CHAT (built, 3c)
      JOB.md                  index written by the store (id, schedule, parent, status, last run); the model never writes it
      job.json                the job's own record, with its approval; the folder name is the job id
      rules.md progress.md    how this job behaves; where it is (a run reads these and the chat's two)
      notes.md                the job's own notes (the chat that made the job may write it; a run reads it as data; the Memory connector's update_notes writes it too)
      work/                   files made for this job (the chat that made it writes them; each save keeps the earlier version in work/.versions)
      notebook/runs.jsonl     what each run did, told to the next run
      runs/<time>.json        the run records; runs/<time>/ is the folder of a run opened as a chat
      (episodes/ is not built yet)
  schedule/                   store-owned records the model cannot reach (jobs.json, approver.json, tasks.json, ...)
  index/  cache/              derived search files; cache/outputs/ and cache/claude-run/ (a cache, rebuilt or expired)
  trash/  logs/  migrations/  deleted things (not built yet), every log file, the migration's own record (plan, journal, report, chats.db.before-<plan id>, plus .1, .2 ... for older copies of the same id)

 prompt for chat X  =  system (principles, me/ files, X's chat folder files, pins, only the jobs X is working with)
                     + tools + [summary + MANIFEST + last ledger lines] + kept steps + message
 on demand (file tools, only me/ and X's chat folder):  notebook/, episodes/ nodes, transcripts, work/
 never loaded: any other chat's folder
```

| Piece | Today | Target |
|---|---|---|
| rules, progress | **built (3a):** per chat folder plus the global `me/` pair, loaded when a chat opens | same |
| notebook, episodes | **built (3a):** inside the chat folder (`notebook/`, `episodes/`); an old chat's folders move by rename the first time it opens, with a link left at the old path. **W1:** the chat folder itself is inside its workspace, and `workspaces_migrate` moves every old place at once, hashes checked | same |
| scheduled job record | **built (0, 3c):** `parent` on the job record; a job folder inside its chat (`<chat folder>/jobs/<job>/`) or `me/jobs/<job>/`, with `job.json`, rules, progress, the notebook of earlier runs and the run records; `jobs.json` is the live list and can be rebuilt from the folders; deleting a chat moves its jobs to `me/jobs/` | same |
| tool-call memory | dropped by the summary writer | actions ledger built by code, in `episodes/` (built in slice 1) |
| old summaries | **built (4):** a tree of notes (`node-NN.md`, `group-NN.md`, `tree.json` in `episodes/`) and a manifest in the frame; the notes text is still appended as before | same |
| limits | see the table in section 2 | built in slice 3b (memory-v2 section 7.1; `STORE/limits.py`) |

## 5. Where to start when you change something

| You want to change | Start in |
|---|---|
| when a chat compacts | `UI/utils/compaction.ts`, `UI/constants/compaction.constants.ts`, `index.svelte.ts:1850` |
| what the summary says | `COMPACTION.DEFAULT_PROMPT` (`compaction.constants.ts:19`), `STORE/summarize.py` |
| what the model sees after a compaction | `sliceAtLastCompaction` (`UI/utils/compaction.ts:54`) |
| what is saved for look-back | `STORE/episodes.py`, `STORE/notebook.py` |
| what goes in the system message | `withLearningNotes` (`UI/services/chat.service.ts:118`) |
| what is private | `STORE/privacy.py`, `STORE/chat_tools.py` |

When you change any of these, update every stale copy in code and docs in the same PR (see `AGENTS.md`).
