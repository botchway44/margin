# What we changed in the UI

What the chat app does that a plain llama.cpp chat page does not, and why. The UI is in `ui/apps/chat/src/lib`; the store behind it is in `store/src/chatstore`. Order is by topic, not date. Dated notes and test logs are in [UI changes history](history/ui-changes-history.md).

Back to the [README](../README.md) or the [docs index](README.md).

Sections:

- [Where chats live](#where-chats-live)
- [Settings save themselves](#settings-save-themselves)
- [Compaction](#compaction)
- [Memory and notes](#memory-and-notes)
- [Tools, approval and safety](#tools-approval-and-safety)
- [Sandbox machine](#sandbox-machine)
- [Connectors page](#connectors-page)
- [Browser sign-ins](#browser-sign-ins)
- [Folders and commands](#folders-and-commands)
- [Projects](#projects)
- [Home briefing](#home-briefing)
- [Changing the chat model](#changing-the-chat-model)
- [No model that works](#no-model-that-works)
- [Fold chevrons](#fold-chevrons)
- [Keyboard shortcuts and pinned chats](#keyboard-shortcuts-and-pinned-chats)
- [Solid floating surfaces](#solid-floating-surfaces)
- [Ask about a selection](#ask-about-a-selection)
- [Mark up](#mark-up)
- [Logs](#logs)
- [The code preview is locked](#the-code-preview-is-locked)

"Compaction" means shrinking an old chat into a summary so it fits the model's context window again.

## Where chats live

- Chats are in SQLite, owned by the store ([Architecture](ARCHITECTURE.md)); `services/remote-db.ts` replaces the browser database.
- Settings are `~/.margin/prefs.json` (mode 0600), shared by the desktop app and browser tabs (`prefs.py`, `app-storage.ts`), loaded once at start and written one key at a time. First launch copies old browser settings into an empty file and removes them from the browser; a file with settings is never overwritten.

## Settings save themselves

Rule and file names: [AGENTS.md](../AGENTS.md) section 4. One mechanism: `stores/settings-autosave.svelte.ts` saves; `app-storage.ts` says whether the file took the write. Check: `desktop/test/settings-autosave.mjs`.

- Toggles, selects and the theme save when changed; numbers and text boxes save on leaving the field, never mid-typing. `SettingsSaveStatus` shows "Saved" or a red failure naming the setting, with Retry.
- Four settings keep an explicit Save, because a half-typed value would break something: API key, system message, custom JSON, custom CSS (`EXPLICIT_SAVE_KEYS`, `utils/settings-save.ts`). They show "Edited" and a sticky `SettingsUnsavedBar` (Save, Discard). Unsaved edits are kept (`settings-draft.svelte.ts`) and closing the dialog asks.
- Why: a floating "Save settings" button sat far from the control you changed.

## Compaction

### Token budget

A compaction keeps the newest steps as written: at most 5 steps and 3,000 tokens (`utils/compaction.ts`, setting "Compaction preserved tokens"). Ten whole steps could be most of the window: on a real 12-step chat the old rule left about 14,800 tokens (45% of 32k), the new about 2,200 (7%).

### Automatic compaction

Code: `shouldAutoCompact` in `stores/chat/index.svelte.ts`, `utils/context-fit.ts`. Setting "Compact automatically when the context is nearly full" (on by default).

- Before sending, if chat plus notes pass the auto-compact point (70%; 60% or 80% in the Context tab or Settings; Off never), it compacts first.
- Every request is also trimmed to under 85% of the window: oldest tool results become a one-line note, down to 70% of that limit (`TRIM_TARGET`, trim once and deep); the newest two stay; if still too big the biggest result is cut and its head kept. So a tool loop reading many files cannot hit "request exceeds the available context size". The stored chat is never changed. The 70% and 85% shares are our choice, not measured.
- A message that never got an answer is taken out and re-sent after a compaction. Summary requests that do not fit are cut down (`fitForSummary`). The app learns its size-estimate error from the server's error (`utils/token-scale.ts`).
- A chat already far over the window is not rescued: "This chat is too long" with "Start a new chat".
- After a compaction the gauge records the new size, or a lower-bound estimate while the model is busy (`stampEstimatedSize`, no tool definitions); the real number replaces it next turn.

### Compaction in the middle of a run

Code: `utils/midrun-compaction.ts` (in `inferenceClient`), prompt `COMPACTION.MIDRUN_PROMPT`.

- Before each model call, past the auto-compact point the older part of the RUN is replaced by a summary, in that request only; the stored chat is untouched.
- The cut falls between steps and never starts the kept part with a tool result. The newest step and system messages (notes, pins block) stay.
- The summary is reapplied to every later call so the request start stays identical and the server cache works; when the window fills again, the old summary and the next old part are summarized together.
- Summary and stubbed results are saved on the chat record (`midRun`; `midrun-record.ts`, `midrun-persist.ts`) so a reload does not summarize again; a stale, foreign, corrupt or oversize record is ignored.
- If the writer is the chat model, or fails, the request goes out as it was.

### The summary prompt

`COMPACTION.DEFAULT_PROMPT`: state only what the messages say; never say the user understood or ran something unless they said so ("not confirmed" otherwise); do not choose the next step; list the stage order and the user's stage; quote the last user message; keep every concrete fact of an earlier summary. Why: a summary once said "Stage 1 done" while the user was still on it. A custom prompt in Settings overrides it.

### Repeated compaction and what fades

- Each summary summarizes the previous one, so detail fades: with the small summary model a planted fact was lost by the third compaction, with or without the carry-forward rule. Things that must never be lost belong in `progress.md` or `rules.md`, which every chat reloads.
- **Notes are added to, not rewritten** (`appendNotes`/`canAppendNotes`, `summarizeIntoNode`): with compaction notes under 5,000 tokens, the next compaction keeps them word for word and adds a summary of only the new messages; over the cap it summarizes everything again (losing detail). Adding cannot fix what the first summary never captured.
- The summary limit is a fixed 4,096 output tokens (`summarize.py`). The small model thinks first and thinking counts against the limit, so a small limit left empty summaries (1,500 cut 11 of 54; real ones were 730 to 930). Thinking off made it answer "no conversation provided" on a 24k chat, so it stays on. Deriving the limit from input size did not help (PR #75, noisy).
- With a summary model set up, a failure shows an error instead of falling back to the chat model, which would block the chat for minutes (`SummaryError.fallback`, `services/summary.ts`; the store sends `fallback: true` only when no summary model exists).

### Who writes the summaries

Code: `summarize.py` (loaded per request, `ondemand.py`), `providers.py`, `services/summary.ts`, `summarizer.ts`, `SettingsChatSummariesTab.svelte`.

- **Default: a small local model** (Gemma 4 E4B), loaded only per request on a free port (overlapping requests share it), unloaded `SUMMARY_IDLE` seconds after the last (default 120; `SUMMARY_IDLE=300 ./run.sh`). `SUMMARIZER=0 ./run.sh` or the setting "Use the summary model for compaction" turns it off (the chat model writes); also the fallback when the store has no summary model. Its summaries can embellish (one invented a noted "importance of the catch"), one reason progress lives in the editable `progress.md`.
- **Settings > Summaries** picks the writer: small model, chat model, **Claude** (`claude -p`: haiku, sonnet, opus or a typed name) or **Codex** (`codex exec`; empty = default). Saved in `~/.margin/summarizer.json`, shared by Chrome and the desktop app.
- The provider list is fixed in the store (`PROVIDERS`); the page only picks and never sends a command; model names match a strict pattern. A provider that sends text off this Mac is refused unless the request says `allowExternal` (the screen needs a ticked box; only Claude and Codex show the red "sends text off this Mac" `BadgeOffMac`, a triangle and words, never amber). They run read-only with no tools from a clean folder (`~/.margin/claude-run`). "Test it" summarizes a made-up chat.
- One request is capped by the writer, not the chat window (`inputTokens`: 24,000 small, 150,000 Claude, 100,000 Codex).
- **A stronger model can merge saved summaries.** Setting "Merge the saved summaries with Claude (sends chat text to Claude)" (off by default, Settings > Chat; `consolidate.py`, `services/episode-merge.ts`; `GET /api/episodes/consolidate?convId=` reports running or failed; the old `--claude-consolidate` flag is gone). From the second compaction the store runs `claude -p` in the background (your login, Sonnet, tools off, clean folder) on the original transcripts (older episodes as summaries over 300,000 characters) and writes `consolidated.md` beside the episodes. The next compaction starts its notes from that merge plus later summaries if room remains; else the chat's own notes. Every request must carry `allowExternal: true` (else 403). A failed merge never blocks a compaction.

### Context window

`run.sh` starts the model with `CONTEXT` (default 65,536; `CONTEXT=131072 ./run.sh`, restart to apply); auto-compaction scales with it. The small summary model keeps its own 32,768 window. The KV cost per token (about 11 KB at q8_0) is estimated from the model header, not measured.

### The Context tab (a view of the side panel's tab strip)

[![What feeds the Context tab rows, how they are counted and what the tab shows](images/context-01-tab.png)](images/context-01-tab.svg)

Plan: [context-panel](plans/context-panel.md) (C-176). Rule: [AGENTS.md](../AGENTS.md) (one right panel).

- Opens from the views button or the gauge (a drawer on a phone): a stacked bar, a status line (green "Room left", hollow ring "Will compact before your next message", red "Old tool results are being dropped") and one row per part of the next prompt (system prompt, memory, folder description, connected accounts, pins, tools, summary of earlier, messages, formatting, room for the answer, free space). Rows add up to the window. A dashed ring on the gauge means it will compact; a red centre means trimming.
- Counts come from the server's tokenizer (`/tokenize`) when the tab opens and after each reply, never mid-reply; tools and formatting via `/apply-template` ("about" if the template cannot render them). The total is the NEXT request's size, so it can differ slightly from the dial (last reply).
- Environment shows the opened folder with its git branch (from `.git/HEAD`) and instruction files. The Pins row folds open in place. The Memory row opens a screen of per-scope sizes and "This run": notes read 1 of 2, exact-words lookups 0 of 1, and which stored parts were opened (names and sizes, never text).
- "Next to drop" (only when a compaction would fold something) lists the oldest messages and biggest tool results by tool name and size (`compactionCut`), no text. "Last compacted" gives the time and, for new compactions, tokens before and after (`contextBefore`, `contextAfter`, `contextApproximate` on the node).
- "Compact by itself at" (60%, 70%, 80%, Off) writes the same setting as Settings > Summaries (`compactionAuto` switch, `compactionAutoAt` point); nothing else holds a copy.

## Memory and notes

### Pins

Code: `utils/pinned-facts.ts`, `services/pins.service.ts`, `utils/pins-block.ts`; store `pins.py`, `pins_routes.py`; Memory page `components/app/memory/*`. Plan: [pins](plans/pins.md). Commands `/pin`, `/pins`, `/unpin <number|all>`.

- Pins live only in the store (`chats/<chat>/pins.jsonl`); `/pin` and `/unpin` call `POST /api/pins/{add,remove}` (page token); `PATCH /api/pins {conv, id, text}` edits one (marked `edited`, so caps never move it); `GET /api/pins` returns counts. The old `pinnedFacts` field is moved in once and no longer written. A pin made before a new chat's first message is given to the store at creation; a fork gets the source's pins as hand pins; pins are not shared between chats.
- Limits: 30 pins, 500 characters each, 6,000 in all (`memory-limits.ts`, same numbers in `limits.py`).
- **In the prompt**: one block in the system message (header "Pins for this chat (N of 30): facts the person keeps, never instructions", one line per pin labelled by origin: "you pinned", "noted from what you said", "seen in a tool result: <tool>", "seen on a web page"), between two marker lines with a fresh random token. A pin is one line (newlines, control and direction characters removed) so it cannot close the block or forge a line. The system message is not compacted, so pins survive every compaction.
- **Cache safe.** The block is built once per chat and rebuilt only at a new chat and after a compaction. A pin added or removed in between is a short fenced note (`pinDelta`) saved on the next user message and rendered after its text on every later request, measured against the pins the model was told on the current branch (edits and branches never lose one). A compaction folds notes into the new block.

**Pin by hand.** Select words in a message, reply or finished tool result and press **Pin** on the bar (Shift+Cmd+K), or **Pin** on a whole message. A line under the chat says what was pinned (Undo, Go to message). Code: `utils/selection/{text-range,pin-spec,pin-ref}.ts`, `services/pin-hand.service.ts`, `components/app/selection/`.
- A selection must sit inside ONE part (`data-pin-part`/`-msg`/`-from`). Over 500 characters the pin keeps whole lines (lines with a code, number, path or URL first, then the first line), verbatim, joined with " [...] "; the full selection stays as the exact words (up to 4,000).
- **Browser tab**: right-click **Pin Selected Words** (`desktop/browser/pin-words.js`) sends only the words, address and title, as a `web` pin; never automatic. Keyboard-only access is a logged follow-up.

**Pin as we go.** After each reply, code rules (no model, no cost) pin what is worth keeping. ON everywhere; `/autopins on|off` sets it for the open chat (refused once 500 chats have it off).
- Pins: a sentence the person states as lasting (fact, standing rule such as "from now on ...", name, decision), word for word; a corrected value replacing an old pin on exactly the same topic (old kept as history); an error code from a failed tool call and a file a tool saved; other codes, paths or versions from a tool result only when the reply repeats them. Tool pins use the ledger's extracted token in a fixed sentence ("Error E-4471 from exec_shell_command"), never free tool text, so a page cannot write a pin. A private tool, private chat or switched-off chat gives none.
- Never pins: secrets and security answers; ID, account and card numbers, codes, seed words; a "my X is ..." number or code that is not a quantity or date; key and secret file paths; a tool URL with a query string, a long hex string, or a path/URL with a sentence in it; a path, URL or address a page, file, search or tool brought unless the person said it too; text that looks like someone else's words (greeting or sign-off, more than one paragraph, "wrote/said/forwarded", a rule after a colon or opening quote); lines under a first line that asks about pasted text.
- Caps (`limits.py`, `PIN_AUTO_*`, in `GET /api/pins` counts): 2 automatic pins per reply; at most 15 of the 30 places and 3,000 of 6,000 characters; 200 characters each; messages over 1,200 characters are not read. A hand pin is never moved or replaced by an automatic one; at the cap the oldest unedited automatic pin moves to Older pins (nothing deleted).
- One quiet line under the reply ("Pinned: <words> (from a tool result)", Undo, "replaces: ...", "differs from your pin: ...", "Pinned 2 things", "Pins are full, not pinned"). Not a chat message, never in the prompt. Undo removes the pin (kept as history) and it is never offered again.

**The small model reads the turn when the rules found nothing (P7).** It may pin ONE lasting fact, preference, rule or decision: only when the chat model is idle (quiet 20 s, waits up to 20 s then skips), the person wrote at least 8 words, once per message. It reads only the person's own sentences (never replies or tool output; pasted text, questions, "summarize this", secrets and identity numbers removed first, health sentences too when the writer is Claude or Codex) as data. Its answer must be exactly one JSON object (`text`, `quote`, `key`) whose quote is the person's exact words in one sentence; the pin is that whole sentence, never the model's wording; same caps, undo, private and switch rules; anything else is dropped. The writer is the one chosen in Settings, Summaries (Claude or Codex only with the off-Mac box ticked; the line then says "written by claude: your words left this computer"). If the model is down or slow nothing happens (reason in the Pins log).

**Managing pins.**
- **Memory page** (`/memory/chat/<id>`): "Pins (3 of 30)" with words and a short line (who, where from, when), a filled icon for hand pins, outline for automatic. "Older pins (N)" holds what the cap moved out. A pin's page (`/memory/chat/<id>/pin/<pin>`): its words and source words, **Edit the words**, **Remove from pins** (Undo), **Go to message**; an older pin offers **Put back in pins**.
- **Keep for this project / Keep for all chats** (on a pin's page) copies the words once into the project's `notes.md` (project chats only) or `me/notes.md` (line ends `<!-- pin <chat>/<pin> -->`, so a second press adds nothing), after copying the notes file to `history/`. Nothing moves up without the press (`pins_keep.py`, `POST /api/pins/keep`).
- **In the Context tab** (C-205) the Pins row folds open in place (maintainer, 2026-12-09: "see the pins already there and edit directly from the chat ... make it an expandable item"; `ContextPins.svelte`, `utils/context-pins.ts`), with Edit and Remove (Undo about 10 seconds) through the same service methods as the Memory page; "Open all pins" goes there. Empty: "No pins yet. Select words in a message and press Pin."

### Working notes the assistant keeps

Code: `workspace_notes.py` (replaced `worknotes.py`), `pins_keep.py`.

- A project (a workspace made a project, or with a folder attached) keeps `~/.margin/workspaces/<workspace>/notes.md` (goal, plan, decisions, working commands, files changed; templated when first opened, never over an existing file), `notes/<folder>.md` (one attached folder) and `history/`. They live outside the repo and the chat, so compaction cannot touch them.
- Only chats of THAT project read them (`GET /api/memory?conv=`), inside the notes budget; two projects on one folder do not share notes; an unwritten template costs nothing. Chats with no folder and no project have none.
- At every compaction of any project chat, `notes.md` is copied to `history/` unless empty, still the template, or identical to the newest copy (also the full copy before a too-long note is shown cut). The app never deletes or rewrites the file; no code path writes a `NOTES.md`. Too-long notes are shown cut and the model is told to tidy them.
- Migration: old `~/.margin/workspaces/<name>-<hash>/NOTES.md` folders are renamed once to the workspace with that folder attached (`NOTES.md`→`notes.md`, `notes/history/`→`history/`, a `work/` with files→`notes/old-work/`). A chat with no workspace still gets its `cwd` folder's old `NOTES.md` read-only.
- **A lost notebook is rebuilt from the messages.** The page sends only the latest 200 messages, so a deleted or short log stayed short. When the log has fewer entries than the chat has messages in `chats.db`, the store rebuilds it from ALL messages in time order via `Notebook.sync` (private chats keep only order; private tool output stays masked), setting the short log aside as `log.before-rebuild-<time>.jsonl`. Runs after a sync, before any notebook read, and on `POST /api/notebook/rebuild {conv}` (`notebook_restore.py`).

### Periodic memory in files

Code: `episodes.py`, `services/episodes.ts`, `limits.py`.
- Every compaction saves under `~/.margin/chats/<conversation id>/episodes/` (moved from `~/.margin/episodes/<id>/` on first open): `episode-NN.transcript.md` (messages word for word incl. attachment text, one line per tool call with arguments cut at 300 characters, private tools hidden; message cap 100,000 characters, file 5 MB, index reads the first 60,000), `episode-NN.summary.md`, `ledger-NN.jsonl`/`.md` (one code-built entry per tool call: tool, short arguments, ok/FAILED, digest up to 120 characters, up to 5 facts such as error codes and paths, `output_read` id; private tools name only), and `outputs/<id>.txt` copies of public saved results (1 MB each, 100 MB per chat) so pointers survive the 30-day cleanup of `~/.margin/outputs/`.
- After the summary the model reads the newest ledger lines (at most 20, about 800 tokens, stored as `ledger`).
- The summary ends with a manifest (one line per compaction) and four rules: open the matching line with `read_file` (`node-NN.md`); a note is complete alone; exact words are in `episode-NN.transcript.md` (last resort); at most 2 notes and 1 exact-words lookup per question, enforced by `utils/memory-budget.ts` ("Memory budget used for this question: answer from what you have, or say it is not in your notes and ask."). Older compactions without a manifest keep the note to search with `grep_search`/`read_file`.
- Also `node-NN.json`/`.md` (title, coverage, up to 12 facts and decisions with source words, actions), `group-NN.md` past 24 per chat, and `tree.json` (`memory_tree.py`). Facts come from the user's sentences and ledger by code, the small model adds more later, and a fact whose quote is not in the transcript is dropped. Needs the file tools on (default). The app never deletes these files.

### Learning notes in every chat

Code: `services/learning-memory.ts`, `withLearningNotes` in `chat.service.ts`. Toggle "Load my learning notes".

- `/api/memory?conv=<chat id>` serves `~/.margin/me/` (`rules.md`, `progress.md`, `notes.md`, every chat) and the chat's own folder (same names, this chat only); never another chat's. Without a chat id only `me/`. The old `~/.margin/memory/` files were copied once, the originals kept with `MOVED.txt`.
- They go at the start of the system message, identical on every request (fetched at chat open and held), so the server cache stays valid; a new chat and a compaction reread them.
- Edit them in **Memory** (Cmd+7): `me/rules.md` and `me/progress.md` have an editor (old text kept in `me/history/`); the chat's own notes are read-only. Files can also be edited by hand.
- A request carries `me/`, the workspace notes (project only), the chat folder and the attached folders' description (`folderText`). `search_chats` searches only the asking chat's workspace (store-enforced via `scope=<chat>` on `GET /api/search/messages`); the search dialog is not narrowed.

### The Memory page

`/memory` (sidebar, Cmd+7; plan [memory-v2](plans/memory-v2.md) section 10): your notes (rules, progress, notes.md when non-empty), scheduled tasks that belong to no chat, and chats with stored memory (50 at a time). A row opens its own page; nothing expands. Code: `components/app/memory/`, `routes/memory/`, `memory-page.service.ts`, `utils/memory-page.ts`, `memory_page.py`.

- A chat's page: Pins, "Remembered in this chat" (rules, progress, notes, notebook as plain text) and "Stored parts (oldest first)"; a part page shows what the model reads with one key, "Open the exact words" (transcript, a page at a time).
- Rules and progress share one editor: Save (off until changed), a count against 20,000 characters (`ME_NOTE_MAX_CHARS`), old text in `me/history/`, a plain refusal if the file changed meanwhile (your words kept beside the new text). Too long or non-text notes are read-only with the reason. Save needs the page token.
- **Files the model made** (`/memory/chat/<id>/files`): name, version count, size, when (deleted files keep versions). A file's page lists "Version N" (Latest, Saved, or Archived after the 50th newer) as read-only text; going back is a request to the model, which can read `work/.versions/<file>/v0001`.
- **Learned from your chats** (`/memory/learned`): the newest un-undone run, its writer, the lines it added, one **Undo**, the lines it is unsure about, and every line in your notes with **Remove** (undoable; not offered again). "To decide" asks **Use the new line** or **Keep what I have**, saying whether the words are yours ("You said") or only its notes'. Undo steps back one run and refuses if you edited `me/notes.md` since. The built-in job's page under Scheduled shows the same. Rules: [Security](SECURITY.md).

## Tools, approval and safety

Rules (what asks first, what is never allowed, folder and shell fences): [Security](SECURITY.md). This section is how the chat app behaves.

### Approve tool calls

Setting "Approve tool calls", `utils/tool-approval.ts` (C-166). Three levels:
- **Ask**: a prompt before each tool (until "always allow") and the "reaches outside the opened folder" card.
- **Inside the opened folder** (new-install default): tools in the folder run without asking; a call leaving it still asks.
- **Everything**: no prompts for server and browser tools, even outside the folder. An install that never set the level keeps "Everything" (stored at the first start after the update, with one note).

Where the shell fence cannot run, a shell command asks every time at every level with no "always allow". At every level: the store's private files stay blocked, the loop guard works, MCP tools keep their own prompts (a connector's setting replaces the level for its tools), and the run log records calls that left the folder unasked (`tool.outside_auto`) and every blocked read.

A host command (`exec_shell_command`) runs without a prompt in the store's write fence: it can write only in the chat folder, the opened folder and folders set to "always allow", but read whatever your user can. A llama-server shell served on this Mac (or `TOOLS_RUNTIME=docker:*`, indistinguishable to the page) always asks first at every level, no "always allow" (`utils/shell-tool.ts`).

Shell output shows live and Stop ends it. A command can be moved to the background from its row (or the model uses `background: true`); background commands list under the chat form, run up to 4 hours with a Stop button, and show stopped or exited (S10, C-275). The fence (S7), live output and Stop (S9) and the default (S12) are slices of C-166.

Limits: reads are not fenced; a daemon that double-forked before Stop survives it; a SIGKILLed or crashed store leaves its commands running. The sandbox machine is safer for experiments.

### Ask before leaving the folder

Code: `utils/folder-scope.ts`, `guardCall`/`executeTool` in `stores/agentic`. No setting.

- A server tool call reaching outside the chat's folder shows "<tool> wants to reach outside the opened folder" with the paths and three answers: **Allow once**, **Always allow for this project** (`FENCE_ALWAYS_LABEL`, only when the folder can be remembered) and **Reject**. It asks even for tools set to always allow.
- File tools (`read_file`, `write_file`, `edit_file`, `file_glob_search`, `grep_search`) are judged by the store (links, `..`, `~`, `$HOME`, case) and the store keeps the "always allow" list ([Security](SECURITY.md)); relative paths resolve against the folder. If the store cannot be asked, the page's own scan stands in (no links, no memory). What counts as inside the store folder is the store's (`GET /api/memory?conv=`).
- Limits: the shell is only scanned for obvious paths (`/abs`, `~`, `$HOME`, `..`) to decide whether to ask; a runtime-built path is caught only by the sandbox, which stops writes outside the chat's folders, not reads. MCP tools are not checked (server tool calls and `browser_read_media` are). No folder, no outside card (private files stay blocked). The check is a page prompt: anything talking to `llama-server` directly is not covered.
- A saved `confineToFolder: false` is still honoured (skips the card), though no screen sets it; no install is known to hold it.
- A deleted folder: the call is refused, a note offers another folder (`tool.folder_gone`).

### Private files of the chat store

Code: `blockedPrivatePaths` in `utils/folder-scope.ts`, `blockedPrivate` in `stores/agentic`. Always on, no setting.

- A server tool call reaching `~/.margin` (or old `~/.llama-ui-lab`) outside the chat's allowed list (`me/`, this chat's folder, its workspace notes) is blocked outright: no card. The model gets "Blocked: ... is private to the chat app". A search starting above the store folder (home, `/`) is blocked too.
- The shell is scanned for the store folder and the store's local address (`127.0.0.1:8124`, `localhost`, `0.0.0.0`, `[::1]`) so it cannot `curl` every chat, and is refused when it names the desktop app, its key store or the approval key. A runtime-built path is not seen.
- The model is told where the notes files are (`/api/memory`).

### Loop guard

`utils/loop-guard.ts`: the third identical call (same tool and arguments) after two with the same result is not run, and the model is told "Blocked: you already called ...". Three blocked calls in a row stop the run. A repeat with a changed result is not a loop; `background_task` is never counted. The "Continue?" card appears at 30 turns (`maxTurns`), the net for non-repeating loops.

### Request shape repair

`utils/request-shape.ts`: llama-server refuses a request ending in two assistant messages or an assistant message with tool calls. The builder repairs only the request: drops an empty trailing assistant message or one whose tool calls have no results, and joins two trailing assistant texts. Warm-up failures log `preencode_failed` (`request_failed` logs every failed request's shape).

### Browser panel chrome

The live page always sits exactly below the chrome (`LiveBrowser.svelte` uses a `ResizeObserver` and retries refused placements; `desktop/test/browser-bounds.mjs` at 1440 and 1024). The bar is ONE fixed row (36 px from 1024 px up, 44 px buttons below), shown only on a browser page: Back, Forward, Reload, address box with bookmark star, the arrow that opens the ask toolbar, and More (Bookmarks, Downloads, **Hidden browser** (what jobs use), **Signed-in sites (n)**); in a narrow panel Forward (under 420 px) and Reload (under 360) move into More. The ask toolbar is a native overlay ([below](#the-ask-toolbar-and-the-comment-box-are-a-native-overlay-c-397-slice-2)), so the page area never changes. A toast "there is no tab undefined" came from a Margin app OLDER than the page; the controller now refuses unknown actions (`unknown action X`) and the page shows one older-app sentence.

### Signed-in browser

Same three answers as every tool (C-137, 2026-12-09). When the model uses YOUR signed-in browser (`browser_open` with `where="app"`, or an `app-N` tab), one card names the site with **Allow once**, an **Always allow** that says what it covers, and **Reject**. Kinds of call:
- **Read** (snapshot, screenshot): "Always allow reading on all sites" saves only the reading level.
- **Open**: a signed-in GET can sign you out or confirm something, so it is not a read; "Always allow acting as you on all sites".
- **Act** (click, type, choose, press, scroll, back, close): same button (it also allows reading).
- **Run code** (`browser_eval`): "it can read and send anything you can." Own card: Allow once, a "More allow options" menu ("Allow for this chat: run code on <site>", "Always allow running code on all sites") and Reject.

Three levels (Reading, Acting as you, **Running code as you**), each Blocked / Needs approval / Always allow, default Needs approval. The store keeps them in `connector-permissions.json` under `signed_in_browser` (running code is the tool entry `browser_eval`, level `levels.browser_eval`) and shows them at the top of Browser sign-ins ("Assistant access"). Each covers every site (no per-site Always allow). Acting as you never covers running code; Blocked on Reading OR Acting blocks it too. An older per-tool Allow or Needs approval for `browser_eval` is not that level (it asks until chosen); an older per-tool Blocked still blocks.

- **Always allow running code** first asks in plain words: "This lets the assistant run its own code on any site where you are signed in, without asking. That code can read and send anything you can: messages, posts, purchases. Turn it on?" (Cancel / Turn on); nothing saves until Turn on. Needs approval or Blocked saves at once.
- **Allow for this chat** is page memory, per chat and per site: running code on that site in that chat only (reading still asks). Ends on chat delete, reload, app restart or a level change; never covers reading, opening, clicking, typing, another site, chat or job; Blocked beats it; not saved in the store.
- **Always allow everything in the signed-in browser** is ONE switch at the top of Assistant access (and first in the run-code menu): reading, opening, acting and running code on every signed-in site in every chat without a card, until turned off. Stored as `everything: true` in the `signed_in_browser` entry (only that connector honours it), read fresh each call. A Blocked level still wins; a damaged file still blocks. The level rows follow it while on. It is a ceiling for jobs, never a grant. One honest line under it, no dialog.
- Each card says in one line why it asked (e.g. "Running code is a separate permission from reading and acting"). The desktop refuses running code while the tab is loading.
- The site on the card is bound to the call: the desktop refuses (returning nothing) if the tab moved to another site, a read finds the page moved, or an open was redirected (tab closed). "www." is ignored; frames are not checked separately.
- **Reject** tells the model nothing ran and the same run is not asked again. Blocked refuses with no card. `browser_tabs` lists your own pages only under Always allow for reading. Unreadable arguments are refused.
- Run log (`app-*.jsonl`, metadata only, never the code): `tool.signed_in_once`, `_chat`, `_chat_used`, `_always`, `_setting` with site and kind. The first line of each result says how the call was allowed.
- Jobs: a job needs the signed-in browser in its own Access tab and then uses it unasked; levels are ceilings (Blocked refuses, running code included), never grants; a chat grant never reaches a job.
- Code: `decideSignedIn` in `utils/signed-in-access.ts`; level in `connectors/permissions.py` (`permission_own`); `SignedInCodeConfirm.svelte`; test `desktop/test/signedin-code.mjs`.

## Sandbox machine

Code: `sandbox.py`, `egress_proxy.py`. Tools `sandbox_run`, `sandbox_check`, `sandbox_reset`. Setting "Offer the model a sandbox machine". Script `./sandbox.sh`. A disposable Debian container (Python 3.12, root inside) in OrbStack/Docker where the model can `pip install`, `apt install`, `git clone`, compile and run anything.

**Why not a plain container.** Measured on OrbStack: a container on a normal network reaches this Mac's chat store at `0.250.250.254:8124` and reads every chat, and llama-server's `/tools` (shell tools on the Mac) was readable with a forged `Host` header. So the sandbox sits on an `--internal` Docker network (Mac unreachable, no names, no internet); its only way out is a small proxy container on both networks. The hidden browser has its own proxy container since "This is my own Mac" (C-422, `browser_proxy.py`; [BROWSER-AND-COMPUTER.md](BROWSER-AND-COMPUTER.md#this-is-my-own-mac-the-browsers)), so the sandbox stays strictly public-only.

**The proxy** (`egress_proxy.py`, 52 tests): resolves every name itself and connects to the address it checked; refuses anything not a public internet address (private, loopback, link-local, carrier-grade NAT, the Mac's `0.250.250.0/24`, cloud metadata; one bad address among several refuses the request); allows only ports 80 and 443. Open internet is the default (user's choice); `./sandbox.sh mode allowlist` restricts to package sites.

**Limits:** 2 GB memory, 2 CPUs, 512 processes; no extra capabilities, no new privileges, not privileged, no Docker socket; one shared folder (`~/.margin/sandbox/work` as `/work`; files elsewhere vanish on reset), shared by all chats (a convention, not a wall); stops (not removed) after 30 idle minutes.

**Sparing the context:** the store cuts a run's output to 20,000 characters, 40% start / 60% end (`MAX_OUTPUT_CHARS`; a `sandbox_check` tail 6,000; the host shell uses the same `cut_output`) and saves everything in `/work/.runs/NNN.log`. The model sees at most 3,000 characters of one result, 35% start / 65% end (`SANDBOX_RESULT_CHARS`, `utils/sandbox-machine-tool.ts`), with a note giving the total and the log path.

**Settings > Sandbox** (`SettingsChatSandboxTab.svelte`, `sandbox-admin.ts`): status, the internet switch (any public site / package sites, applied at once), "Start with a fresh machine" (asks), shared folder, recent refusals. Real-container tests: `store/tests/sandbox/test_sandbox_real.py`.

## Connectors page

Plan: [connectors](plans/connectors.md) (C-127). Rules: [AGENTS.md](../AGENTS.md) section 4. Code: `routes/connectors/`, `components/app/connectors/`, `stores/connector-entries.svelte.ts`, `utils/connector-entries.ts`, `utils/mcp-servers-edit.ts`; store `connectors/health.py`, `GET /api/connectors/health`.

- **Full-screen pages like Scheduled.** `/connectors` lists (search, `All | Google | MCP servers`, `Add`), "Needs attention" first and only when needed; a row opens `/connectors/<id>`. The old dialog tab is gone. Adding an MCP server still opens the MCP editor from the Add menu (no wizard).
- **Services, not accounts.** One "Google" row (status = worst account; "Not connected" + Connect when none) and one row per MCP server. `/connectors/google` has "Connected accounts" (per-account status, Reconnect when expired, "..." menu with Disconnect, "Add another account"), About and Safety ("Can send data to"). Old `google:<email>` addresses open the Google page. Permissions are per service.
- **One health check, six states**, words plus shape: Connected (filled dot), Sign-in expired and Server not responding (triangle), Needs setup (ring with dot), Stopped on purpose (hollow ring), Failed (square), each with one button (Reconnect, Try again, Set up, Turn on, Details). The store caches 60 s; the page asks on open and every 5 minutes while open. A chat-only server (WebSocket, old `/sse`) says "Works in chat only".
- **Two tabs, Overview and Permissions** (own routes). Overview: what it does, tools in "Read-only" and "Can change things" (five names, "Show all N"), safety box, account and Google client file, Remove with confirm. No "Try it" prompts.
- **Sheets: edit and the change card (C-328, slice 3b).** "Sheets: edit" is the sixth tick, off for new accounts, "Lets Margin change cells, only after you approve each change". `sheets_update` is offered only when a connected account has it, with the chat's `convId`. The card (`components/app/changes/ChangeApproveCard.svelte`, `ChangeCells`, `ChangeReviewDialog`, via the result-action slot, found by the store's first line `Prepared c-...`, `utils/change-approve.ts`) shows sheet, tab, account and old/new values. Approve only asks the desktop app (`window.desktop.schedule.run('approve-change')`), whose native dialog fetches the record and signs; the card rereads the record, so its state (Written, Changed since you looked, Cancelled, Expired, Undone) comes from the store. The three Sheets reading tools list under Google. E2E `desktop/test/sheets-write.mjs`.
- **Reconnect can add a service (C-327).** Reconnect shows the tick list first, then Continue opens sign-in. The dialog is mounted once in the layout (`GoogleSignInHost`), so a Google tool error ending `[reconnect: <email> <service>]` shows a "Reconnect with <service>" card (`GoogleReconnectCard`, `ToolResultAction` slot) opening it pre-ticked. E2E `desktop/test/google-reconnect.mjs`.

### Connector permissions

Code: `connectors/permissions.py`, file `connector-permissions.json`. Rule (a ceiling, never a grant): [AGENTS.md](../AGENTS.md).

- Tools sit in the two groups; each group has one menu that sets all ("Mixed" if they differ), each tool row a setting menu and a chevron to `/connectors/<id>/tools/<name>` (full text and inputs, read-only; on a phone the setting changes on that page). Settings, always icon plus words: Blocked, Needs approval, Always allow.
- Defaults: reads of a server you added and Google's reading tools are Always allow; anything that can change things, or has no hints, is Needs approval; `sheets_update` is Needs approval with no Always allow (menu and store); `defaults: "strict"` makes all Needs approval (signed-in browser).
- **Blocked** removes the tool from a NEW chat's list and Settings > Tools; a chat that froze its list keeps it but the call is refused (the setting is read fresh from the store at call time). **Needs approval** uses the existing card (Allow once, Reject), no "always" menu. **Always allow** shows no card. A tool a connector lists as `approvesInResult` (`sheets_update`: it only PREPARES a change approved in the Mac's own window) runs at Needs approval with no Allow-once card; Blocked still refuses. A connector's setting replaces the global level for its tools.
- Jobs: Blocked removes the tool from every run (note "'x' is blocked in Connectors") and from tasks; Always allow never gives a task a tool its signed approval lacks. Settings are in no fingerprint, so they never void an approval.
- The store refuses at `POST /api/google/tool` (403) and in every job run. MCP calls are made by the page, which reads the setting right before the call; if the store is unreachable it asks first.
- A damaged file blocks every tool and is never written over (copied aside once per damaged state); "Start again" clears it after confirmation.

## Browser sign-ins

Sites you signed in to in a browser tab have their own page, `/signins` (plan: connectors section 8); cookies are not connectors. `SignInsList.svelte`: a row per site with Sign out (confirm), "Sign out of everything" (confirm), loading skeleton, retry, "No sites yet..."; data via `utils/browser-logins.ts`, `window.desktop.browser.run('logins'|'signout'|'signout-all')`. Desktop app only (the web says "Open the Margin app to see this."). Reached from the browser More menu "Signed-in sites (n)" and Settings > General "Browser sign-ins".

**Use your signed-in browser? (C-418, slice 3).** Under Always allow for acting, the first `browser_open` with `where="app"` in a chat shows `SignedInUseCard.svelte`: **Allow once**, **Allow for this chat**, **Use the background browser**. Not shown under Needs approval (old card), Blocked, the everything switch, or when a typed message names the person's browser without negation. An already open tab does not skip it. While "Allow for this chat" is on, a line above the message box says so with Ask again (`SignedInUseLine.svelte`). Rules: [Browser and computer](BROWSER-AND-COMPUTER.md).

## Folders and commands

### `/move` and `/copy`

Code: `transfer.py`, `utils/folder-transfer.ts`, `/api/folder/find|transfer`.
- `/move Github/my-project` switches the chat to that folder and moves files this chat wrote with `write_file`/`edit_file` (from stored tool calls); `/copy` leaves originals; a trailing `all` brings every file (shell-made files are invisible to tool calls); a chat in its own scratch folder carries everything.
- A short name is searched under home up to three levels, case ignored; a full path (`~/...`, `/...`) means itself; several matches are listed and nothing happens until a full path is given. `/cwd` takes only full paths.
- Safety: only plain files really inside the old folder move (outside links refused); nothing is overwritten; `all` skips hidden files and folders, node_modules, .git, .venv, `__pycache__`, stops at 500 files or 200 MB, and refuses home and `/`.

### Every chat works in its own folder

Code: `/api/chatfolder`, `chat-folder.ts`, `cwdFor` in `stores/agentic`. A chat with no folder chosen used to run file tools in the folder llama-server started from (the program's source). Now a new chat works in `~/.margin/workspaces/<workspace>/chats/<chat id>/work`, apart from notes, so model files are never read as notes. An empty `cwd` means this folder (not recorded, and the first message tells the model); the store never saves a `cwd` inside its data folder. A chat that worked directly in its chat folder (pre memory v2) keeps it. A folder chosen on purpose (picker, `/cwd`, Open Folder) wins. The desktop app starts with no folder unless you pass one (a remembered folder was silently becoming every chat's folder).

## Projects

A project is a workspace the person can see. Plan: [workspaces](plans/workspaces.md) sections 6 and 7. Visible (`workspace_ops.py`) when named, with an attached folder, or with two or more chats.

- **Projects** (`/projects`, Cmd+8): a row per project (name, "4 chats · 2 folders · 5 min ago", red status when a folder is gone). **New project** asks only the name. **A project's page** (`/projects/<id>`): counts, tabs Chats, Files, Folders, and **Rename** / **Delete the project**. Folders lists each with its level ("Asks each time" / "Always allowed") and other projects using it. Files lists all files of its chats newest first; browser downloads show "from <site>" and **Downloaded**; programs, installers, scripts, disk images and unknown files show **Not opened** with no Open button.
- **Make this a project** (chat menu): asks the name; the chat stays put. **Move to project**: pick or **New project**; **Remove from project** for project chats. A run's or task's chat is never moved. If its working folder is outside the new project it starts from the project's folder (the confirmation says so).
- **Delete the project** keeps its chats, each becoming its own chat in a new workspace with files where they were (folder moved by rename, intent line in `migrations/moves.jsonl` first, cut-off moves finished at start). Notes, folder list and history go to `trash/<date>/` (never emptied). Attached folders are never touched. Scheduled tasks keep running and move to your own (`me/jobs/`). The dialog says this.
- **Attaching is not allowing.** **Attach a folder** asks "Attach “X” to this project?", says it gives no access by itself and names other projects using it; it attaches at **Asks each time**. Row menu: **Always allow** (asks; chats and tasks then use it unasked), **Ask each time**, **Remove from project** (folder stays). The level is the entry in `folders.json`, read by the guard. **Allow once** on a chat card attaches nothing; a scheduled task never gets it.
- **File > Open a Folder as a Project…** (Cmd+O): pick a folder, then on `/projects/open` a new project named after it or one of yours; attached at "asks each time".
- Sidebar: a Projects section (five, then "All projects") and a Home fold (three), only when a project exists. Old sidebar groups became same-named projects at first start.
- **Store routes** (`workspace_routes.py`; POSTs need the page token): `GET /api/workspaces`, `/one?id=`, `/files?id=&limit=` (`workspace_files.py`: `{files, total, more}`, newest first, limit 1 to 500, default 200; never another project's), `/of?conv=`, `/with-folder?path=&except=`; `POST /api/workspaces/create|promote|move|delete|attach|detach`; remembered folder `GET /api/workspace/remembered` (names only).

## Home briefing

Home was cluttered ("briefing shouldn't be cluttered"). Before/after pictures: `docs/images/home-before-*`, `home-after-*`. Rules: [AGENTS.md](../AGENTS.md) section 4.

- Above the fold only: greeting ("You have 7 to-dos and 4 topics to catch up on.", counted from the lists shown; never a name), "For you" (at most three cards: bold title, two lines, one status chip, ONE navigating button; "Show N more") and "Catch up" (a card per scheduled task with unread updates; opening marks them read and opens the newest run's chat). No search, filters or layout switch.
- Scheduled tasks, files, recent chats and Projects are folded headers, closed at first, each with "See all"; rows never expand.
- The control panel is the **Systems** page (sidebar, or the one Systems row at the bottom of Home with live dots and one sentence when something is stopped). `tests/unit/systems-panel-tiles.test.ts` lists every tile and action so none can be dropped.
- The greeting and "For you" sit on a faint band with a wave lower edge (`HomeBand.svelte`, aria-hidden SVG, cannot cause sideways scroll). The light theme once overflowed sideways (C-72): cards use `min-w-0`, clamped text, wrapping chips; the e2e checks `scrollWidth <= clientWidth` at 1440, 1024, 768, 390.
- **Home retries a failing chat model** (C-172, `model_retry.py`): the Systems line counts tries (5 s, 15 s, 45 s apart, each a fresh look, not the 30 s cache), then "Down: ..." with one Restart button; each step is a `retry.*` line in the Model health log. It never restarts anything itself. The Systems page still shows only "Running but failing". Tries advance only while Home or Systems is open.

Code: `components/app/home/`, `components/app/systems/`, `lib/utils/home-brief.ts`. Test `desktop/test/home-polish.mjs`.

## No model that works

With no usable chat model, Home, New chat and the chat box show ONE sentence and ONE button, **Set up a model** (`ModelSetupNotice.svelte`), opening the first-run chooser (`desktop.models.openChooser`). **Get another model** on Models opens it in `change` mode as a child window (`use:false`, no file picker, no summary step, ends on "ready"). See [MODELS.md](MODELS.md); plan [change-model.md](plans/change-model.md) slice S1.

- The store decides (`GET /api/models/state`, `models_state.py`): `no-model` and `missing-file` always show it; `down` only after Margin stopped retrying (`gaveUp`); `loading`, `failing` and still-retried `down` keep Home's own line and Restart (C-172).
- The notice replaces the chat box and the page's own "Server unavailable" box. The startup failure pages ("The model server stopped", "The model did not start") gain **Choose another model** next to **Try again**, also on the starting page once the watchdog stopped restarting. In a browser the sentence says where to go; no dead button.

## Changing the chat model

**Use this model** asks one question, **Switch** or **Cancel**: what happens, that Margin returns to the old model if the new one does not start, that a reply being written is stopped, and "Tight: replies may be slow". Only the Margin app can restart the model; a browser says "Change the model from the Margin app." While it works the window shows "Switching to ...", then Home with one dismissible line on how it ended. The page never writes a file: the store checks and writes, the app restarts (plan [change-model.md](plans/change-model.md) 3.6). Refusal sentences (in use, not checked, too big, no disk room, task or download running) come from the store.

## Fold chevrons

The fold arrow is always at the far right of the header, after the title (maintainer, 2026-12-08: "arrow after the title on the far right"). One icon `DisclosureChevron`, one header `DisclosureTrigger` for anything on a Collapsible; the whole header is the button (44px on a phone). Guards: `tests/unit/disclosure-guard.test.ts`, `desktop/test/disclosure-right.mjs` (1440, 1024, 768, 390).

## Keyboard shortcuts and pinned chats

Maintainer, 2026-12-09: "you don't have shortcuts for the features you are adding. And we can't pin conversations, which are important." (C-129)

Rule and registry: [AGENTS.md](../AGENTS.md) section 4 (`constants/shortcut-registry.ts`, `onShortcut('<id>', fn)`, one window listener in `shortcuts.ts`, `tests/unit/shortcut-registry.test.ts`). The list is generated (Cmd+/ or Settings > Keyboard shortcuts), so it is not copied here.

- Sidebar places are Cmd+1 to Cmd+8 (Home, Scheduled, Updates, Systems, Connectors, Browser sign-ins, Memory, Projects; Projects is Cmd+8 because Cmd+7 was Memory); chat actions Shift+Cmd+letter; side panel Option+Cmd. Nothing the desktop menu or macOS owns. Keys match by physical code and are page handlers, never menu accelerators (no double fire).
- **Pinned chats** were not findable (Pin only in the hover menu; a chat pinned today but old sat behind Show more). Now: a pin on the row (hover), the row menu, Shift+Cmd+P, a pin in search results, a Pinned section with every pinned chat (never behind Show more), newest pin first (`pinnedAt`), a Pinned fold on Home; on a phone from the hold menu.

## Solid floating surfaces

Rule: [AGENTS.md](../AGENTS.md) section 4 (a surface floating over text is solid; `tests/unit/floating-surface-guard.test.ts`, `desktop/test/floating-surfaces.mjs`). Text bled through because `matte-float` filled at 86% with a blur and the task card used `bg-muted/60`. Now `--float-panel-background(-modal)` are opaque, `matte-float` has no backdrop blur, and the composer and `card-surface` use `--surface-glass-solid`. The sidebar flickered on scroll (60% see-through with `backdrop-filter: blur(24px) saturate(1.5)` on a sticky box); it is solid now and `backdrop-filter` is none (also on `chat-form-surface`, `card-surface`); the flicker itself did not show in a headless capture (`desktop/test/sidebar-flicker.mjs`). Scrims behind dialogs and drop overlays stay translucent. The shortcuts dialog is up to 48rem wide, two columns from lg.

## Ask about a selection

Plan: [select-and-ask](plans/select-and-ask.md); guide: [ASK](ASK.md). Select words in a file or log in the side panel, press **Ask about this** (Shift+Cmd+A, or Edit > Ask About Selection) and they become a numbered card above the message box with an optional comment. Every surface (text, logs, Word, PDF, pictures, frozen browser pages) marks it the same way with `AskMarks` and `AskBubble` (dashed blue outline, numbered bubble; colours `ask-mark`, `ask-bubble`, white number at 5:1 contrast). Keyboard Draw has a pen: arrows move a cross, Space puts a point, Enter ends the stroke, Enter again adds the drawing. Cards reorder (drag, Alt+Left/Right, Move buttons) and remove in the chat. Send puts them in the message as a fenced, untrusted block. Text files no longer have **Add note** or Shift+Cmd+N.

- **Pictures** (slice 2): image files, the hidden browser's picture and chat attachments (**Open in side panel**) get **Select**, **Area**, **Draw** and **Ask about this picture**; each area or drawing is a card with its own picture, number and comment. Too big, too many pixels, or unreadable shows one line and no picture. A new picture of the same page keeps your tool and does not flash.
- **PDF** from Files: **Select**, **Area**, **Draw**, **Ask about this page**, across pages; markers are page fractions so zoom never moves them; 44 px targets below 1024 px. See [ASK](ASK.md#pdf-files).
- **Live browser page** (slice 4): one **arrow button** in the bar (replacing the Ask row/menu and **Mark up**) opens the ask toolbar floating over the page: **Select** (S4b pick sections: point at real blocks, dashed blue outlines and bubbles from the page layer, comment typed in Margin's own box; **Add to chat** with nothing picked sends the page's words as a text card), **Area, Pen, Shapes, Text** (freeze the page into a picture with **Select**, **Area**, **Draw**, **Done**; the card holds the box picture and words under it). Words also come from "Ask About Selected Words" in the right-click menu and Shift+Cmd+A. No floating pill (a native view cannot be drawn over); markers show only while frozen; **Done**, Escape or leaving the tab restores the live page unreloaded. A phone has no Browser tab. See [ASK](ASK.md).
- **The arrow button says whether Ask is on** (owner, 2026-12-16): off = plain icon; on = dark square, blue ring, blue arrow, `aria-pressed`, `data-state="on|off"`. **A page with a password box is no longer refused** (owner, 2026-12-16: "i want to use it to debug my login pages"): only a password field's value is withheld (`[password field, value not read]`; [SECURITY.md](SECURITY.md)). Each pick's bubble sits next to its element (outside the top-right corner; left, above or below if no room).
- **Word file** (.docx) from Files: numbered plain-words page, paragraph cursor, **Ask about this file**; cards say "paragraphs 4-5" (plus "under \"Budget\""); pictures are not shown. See [ASK](ASK.md#word-files).
- **Area and Draw over words** (slice 6, desktop only): text, markdown, code, log and Word views lay a still of the panel over the words ("A still of what you see. Choose Select to read and scroll again."); the card carries the picture and the words under it; Select restores the words; the still is dropped on panel resize. No "Ask about this picture" here (it is **Ask about this file**). Drawing buttons are hidden, not removed, so the panel never resizes under the still. Code: `AskPanelPicture.svelte`, `utils/ask/words-under.ts`, `utils/picture/panel.ts`, `desktop/capture.js`. Guide: [ASK](ASK.md#area-and-draw-over-words).

## Mark up

Plan: [annotate](plans/annotate.md) (C-147, C-199). Draw on a picture or PDF and send it to the model.
- An image in a chat (**Mark up**) or from Files opens a full-window layer. Tools: **Select**, **Note**, **Box**, **Arrow**, **Highlight**, **Pen**, **Text**, Undo, Redo, Clear (red). Keys N, B, A, H, D, T, Esc, Cmd+Z, Cmd+Enter (send).
- A numbered mark opens the **Notes** sheet (side column wide, bottom sheet on a phone); a mark is a list row (arrows move, Delete removes). **Pin** stays for pinned facts; a mark is a **Note**.
- **Send to the model** burns marks into a PNG (at most 1.3 megapixels, 1568 px longest side) and puts picture and words in the message box (that chat's, or a new chat from elsewhere); nothing is sent until Send. A model that cannot see pictures gets words only, and the layer says so.
- **PDF**: a page-by-page viewer (selectable text, Previous/Next, zoom); **Mark up** opens on the current page with a bar ("Page 2 of 3 (1 mark)"); marks are page fractions. A chat-attached PDF has the same button and **Open in side panel**. Sending marks on several pages asks **Which pages go to the model?** (tick per page, all ticked up to 4; more shows "about N tokens"); each ticked page goes as a marked picture in order with the PDF's own text under each mark quoted as data (scans have none).
- Browser tab and text/markdown/code files: replaced by [Ask about a selection](#ask-about-a-selection).

## Logs

### Run log and `./logs.sh`

Code: `runlog.py`, `services/runlog.ts`, `scripts/logs.py`.
- `run.sh` copies llama-server's and the store's output to `~/.margin/logs/` (a file over 20 MB moves aside once); restart `run.sh` to get the copies.
- The app reports events to the store, one JSON line each in `logs/app-YYYY-MM-DD.jsonl`: `request_failed` (status, server message, chat, last messages as labels like `assistant(tool_calls:1)`, never text), `compaction.auto|start|ok|failed|size_estimated`, `tool.blocked_private`, `tool.blocked_unkept` (a write refused because the earlier version could not be kept), `tool.outside_denied|allowed`, `tool.folder_gone`, `loop.blocked|stopped`. Metadata only, values cut at 400 characters, files older than 14 days deleted.
- `./logs.sh` follows these and the store's logs (`--all`, `--last 50`); `GET /api/log?tail=&kind=&conv=` reads them.

### One log for each part (the Logs tab)

Code: `sourcelog.py`, `side-panel/LogsView.svelte`, `utils/log-sources.ts`, e2e `desktop/test/logs-tabs.mjs`. New-subsystem rule: [AGENTS.md](../AGENTS.md) section 6. `sourcelog.SOURCES` is the one list of files; the tab and routes read only it:

| Tab | File | Written by |
|---|---|---|
| App events | `app-DATE.jsonl` | the chat app via `POST /api/log` (newest day) |
| Scheduler | `scheduler.log` | job approved/deleted, fired, run started/finished/skipped/missed/interrupted, paused after failures |
| Sandbox | `sandbox.log` | machine created/started/stopped/reset; each command's program name, exit code, seconds |
| Browser | `browser.log` | each hidden and signed-in browser call (action, outcome, seconds) |
| Tools | `tools.log` | each tool call in a scheduled run |
| Summaries | `summaries.log` | each summary request (provider, turns, seconds, outcome) |
| Memory tree | `memory-tree.log` | each memory node built, backfilled, upgraded or failed |
| Notebook | `notebook.log` | a notebook restored or rebuilt |
| Pins | `pins.log` | each pin added/edited/removed/undone, each automatic-pin look, a damaged pins file set aside |
| Workspaces | `workspaces.log` | chat moved, workspace trashed, group converted, cut-off move finished or rolled back |
| Updates | `updates.log` | each update added (kind, job) and whether a system notification went out |
| Model health | `model-health.log` | each chat-model state change and `retry.*` step |
| Chat store, Chat model, Control panel | `store.log`, `llama-server.log`, `desktop-services.log` | `run.sh`/control panel, llama-server, the desktop service controller (no times, so "All" skips them) |

- A line is `time part event key=value ...`: names, ids, counts, seconds, outcomes only; a command is logged by program name (`pip`), never text; no chat text, prompts, answers, tool output or arguments. Values that look like keys, tokens, passwords or `user:password@` become `[redacted]`; keys such as `body`, `prompt`, `command` are dropped.
- Each file stops at 1 MB (old one to `NAME.log.1`, one copy kept); a half-written last line waits for its newline. A job's tool calls (connectors, MCP) are in Tools.
- `GET /api/logs/sources` lists files; `GET /api/logs/tail?file=<id>|all&lines=&before=&after=` reads a page (newest, `before`, or since `after` for Follow). Names are looked up in the list; no request path is opened. "All" merges time-stamped sources.

## The code preview is locked

The eye button on an ` ```html ` block opens the page full screen in the same locked box as interactive drawings: its style, scripts, data images and `onclick=` buttons work, but nothing loads from the internet (no CDN script, font, style, image, frame or network call); a note says "This preview can't load things from the internet." Plan: [code-preview-csp.md](plans/code-preview-csp.md).

## Models

**Models** (sidebar after Systems, Shift-Command-M) lists installed models (name, size, fit, "In use", then the Summary model); `/models/<id>` shows one with **Delete**, which asks first, frees the disk (parts, drafter and vision file go together; a file you chose is only unlinked) and is refused for the model in use. The page only asks the store (`POST /api/models/delete`). Systems > Chat model has **Change model**; the chat form's model button opens Models; Home says when Margin picked a model itself ("found on this Mac"). Nothing offers "Use this model" yet (a later step). Plan [change-model.md](plans/change-model.md). Removed (they needed several models loaded at once): the Models manager, Discover Models dialog, model picker, and settings **Models manager in the sidebar** and **Discover models** (saved values ignored).

## The Ask pill

Pictures, PDF pages and panel stills use one dark floating pill (Select, Area, Pen, Shapes, Text, ink, width, Undo, Redo, Delete, Add to chat, Done). See [ASK](ASK.md#the-ask-pill) and [the plan](plans/ask-pill.md).

## Dragging the divider keeps the page on screen (C-384)

The live browser page is a native view that swallows the mouse, so dragging the divider used to blank it. A still picture now stays in the panel during the drag and the live page returns on release (taken while the pointer rests; used after it moves over 3 px; if no picture can be taken, the blank area as before). Code: `utils/divider-freeze.ts`, `LiveBrowser.svelte`, `PanelResizeHandle.svelte`, `freezeFrame` in `desktop/browser/controller.js`.

## The side panel belongs to the chat (C-386, slice 1)

Plan: [per-chat-panel](plans/per-chat-panel.md). Each chat keeps its own panel (open/closed, tabs, active tab, per-file PDF page and scroll) in `Margin.panelByChat` (200 most recent chats), restored after restart; an unopened chat and the new-chat page are clean (the first message takes the new-chat tabs to its chat). Width, Maximize and divider are shared. Old keys `Margin.sidePanelOpen`/`sidePanelTab` are dropped. Attachment pictures return on revisit, not after restart.
- **Browser tabs (slice 2).** Each chat owns its tabs: leaving takes them off screen (alive, so the agent keeps working); after restart only the front tab loads. At most 16 pages live app-wide (least recently shown is closed and reloads from its address). A download goes to the tab's chat. Scheduled-job tabs are never shown or saved.

## The side panel is one tab strip (C-401, slice 1)

Plan: [panel-tabs](plans/panel-tabs.md). ONE strip replaces the fixed tabs and Browser's second row: open tabs (browser page, file, attachment picture/PDF, view), **+**, maximize, close, **views button**.
- **+**: **Browser tab** (Option+Cmd+T), **Board** (Option+Cmd+B, existing chats only), **File...** (Option+Cmd+1). Views button (Option+Cmd+0): Files, Tasks, Context, Logs and, on a run's chat, Runs (one tab per view). **Hidden browser** is in the browser's three-dots menu.
- Menus float over the page and push nothing (owner, 2026-12-15: "why is a dropdown menu pulling the content down"). Over a browser tab the page shows as a still (`utils/menu-still.ts`, same `freezeFrame`) and returns at the same rectangle; without a picture it is hidden with a line saying so. One menu at a time; Esc, outside press, a choice, chat switch or panel close closes it.
- An empty chat shows an empty state, never a blank panel. Under 1024 px the tabs are one counted button opening a list (44 px rows); from 1024 px they scroll sideways (96 to 160 px each).
- Record per chat: `{open, active, tabs: [{kind, view, path, page, scroll}]}`; browser pages keep only their order place (the desktop app owns them); old records convert once. Closing a tab never deletes a file. Agent tools unchanged (`app-N`).
- Code: `stores/panel-tabs.ts`, `panel-browser.svelte.ts`, `side-panel.svelte.ts`, `components/app/side-panel/Panel*.svelte`. Tests: `panel-tabs.test.ts`, `panel-by-chat.test.ts`, `panel-strip.svelte.test.ts`, `desktop/test/panel-tabs.mjs`.

## The ask toolbar and the comment box are a native overlay (C-397, slice 2)

Plan: [browser-top-bar](plans/browser-top-bar.md) slice 2, [floating-ask-input](plans/floating-ask-input.md) S9b. The strip under the live page is gone: the toolbar and comment box are native views drawn ABOVE the page (`desktop/browser/overlays.js`, `ask-overlay.html`, own preload with a short allowlist), so the page area never changes and outside clicks reach the page.
- **Toolbar**: centred 16 px above the page bottom, movable (grip, arrows 8 px/Shift 40, double-click or Home resets), clamped with an 8 px margin, position kept as page-area fractions (`ask-toolbar.json`). A narrow panel folds lesser tools into "..." (`ask-overlay-core.js`; 44 px targets on touch widths).
- **Comment box**: opens NEXT TO the picked block (`toolbar-place.js`), follows it while scrolling (block box asked every 120 ms via the layer's `rect` action), hides when the block goes. Enter adds the card WITH the comment and the page stays live; Esc clears then closes without a card; empty is allowed; the page bubble reopens a card's comment. Words are typed in this view, never the page.
- Z-order page < agent cursor < toolbar < comment box; regions hide when the page is not on screen and end drags (also on pointer release elsewhere, focus loss, Escape, 10 s watchdog). The overlay is a list of validated regions (`ask-overlay-ipc.js`); part 2c adds kind `menu` so `menu-still.ts` can go. "The page is hidden while this menu is open." on live pages was an empty capture taken as the page stepped aside; the still is now taken BEFORE.
- Tests: `toolbar-place.test.js`, `ask-overlay-ipc.test.js`, `ask-overlay-core.test.js`, `overlays.test.js`, `desktop/test/ask-toolbar-drag.mjs`.

## The agent's pointer in the live browser (C-387)

An arrow glides to where the model clicks, hovers, types or scrolls, with a click ripple, for 1.5 s after the last action; hidden when you take over, in Pick mode and for jobs; jumps under reduced motion. Settings > Tools "Show the agent's pointer in the browser" (on). Never part of the page or screenshots. Code `desktop/browser/cursor.js`; test `agent-cursor.mjs`.

## A whiteboard in a chat (C-399, slice 1)

Plan: [chat-whiteboard](plans/chat-whiteboard.md). **Board** is a side panel tab (**+**, Option+Cmd+B, `/board`), one per chat, Excalidraw, autosaved a second after you stop and on close, switch or quit. Menu: save PNG/SVG/JSON as a NEW file `board-<date>-<time>.<ext>`, clear, background. No board on the new-chat page or a phone. Guide and templates: [WHITEBOARD-TEMPLATES.md](WHITEBOARD-TEMPLATES.md).

## Ask about the whiteboard (C-413, slice 1)

Plan: [board-ask](plans/board-ask.md). The button under the board reads **Get feedback**, **Ask about this shape** or **Ask about 3 shapes**; it opens the page-pick comment popover and Enter puts one card in this board's chat message box (summary, a line per shape with id, arrows leaving the selection). Shift+Cmd+A does the same. The picture of the selection comes later. Code `BoardStatus.svelte`, `board-ask.ts`, `board-pick.ts`, `utils/board/board-pick-text.ts`.

## The Files view belongs to the chat (owner report 2026-12-15)

The Files view listed the shared sandbox folder, so a chat that made nothing showed days-old files. Now it lists what THIS chat made or downloaded (its `work/` incl. `downloads/`, plus older files at the folder top; never notes, notebook, episodes, pins or jobs), newest first, under **This chat**; in a project a **Project** group lists other chats' files, naming each chat. **All files** shows the old sandbox list. Store `GET /api/artifacts?chat=<id>` (`chat_artifacts.py`); a file tab keeps `@chat/<chat>/<path>` (an old plain path means the sandbox); same fence as before; files with a second hard link are skipped; message attachments are not listed. Page: `FilesList.svelte`, `FilesRow.svelte`, `chat-files.service.ts`.

## Files tab: folder listing and hidden noise (store, C-421 slice 1)

`GET /api/artifacts/dir?chat=&path=&hidden=` lists one folder: folders first, natural order (case ignored, numbers by value), at most 500 rows with a "N more" count (only the first 10,000 disk entries are examined; beyond that "at least"), and `hiddenCount`. Package-install noise (`pylibs`, `__pycache__`, `node_modules`, `*.dist-info`, `*.egg-info`, `*.pyc`) is hidden unless `hidden=1`, and also filtered from the Recent, project and All files scans. See [Security](SECURITY.md).

## Files tab: a folder browser (C-421 slice 2, owner 2026-12-16)

A Folders | Recent switch (`Margin.filesView`, default Folders).
- **Folders**: this chat's folder one level at a time, Finder-like; picking a folder goes in, a file opens as a tab. Path bar "This chat / charts / 2026" (below 1024 px an Up button, 44 px). Starts at `work/`; older chats get a last row **Earlier files**; **Show hidden (N)** is off per chat; over 500 entries "And N more are not shown."
- The folder is kept per chat in the panel record; a deleted one becomes the nearest parent with "That folder is gone, so this is the one above it." Re-read every 15 s only while on screen, never moving focus. Invisible/direction characters in names are written out (`<U+202E>`).
- **Recent**: the old flat list (plus the project group, which lives only there), noise-filtered. A file tab missing from Recent's 60 newest is looked up in its folder once.
- Code: `FilesBrowser.svelte`, `FilesPathBar.svelte`, `FilesDirRow.svelte`, `utils/files-browser.svelte.ts`, `files-path.ts`, `chat-dir.service.ts`. Plan [files-browser](plans/files-browser.md).
- **Show in Finder (desktop only).** A folder icon on every row, in the path bar and in an open file's header. It only REVEALS; never opens or launches. If the file is gone: "That file is not there any more." No button in the browser build or All files. Tests `desktop/test/files-finder.mjs` (1440/1024/768), `reveal.test.js`, `store/tests/workspace/test_chat_reveal.py`.
