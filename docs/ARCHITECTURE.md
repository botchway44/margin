# How Margin is put together

What is in each folder of the repo, and how the parts work together.

Back to the [README](../README.md) or the [docs index](README.md).

## What it is

Margin starts from the llama.cpp chat UI. Chats are saved in a SQLite database on your disk, not in the browser. We use it as a learning chat; later it can front tools such as email and a better PDF reader.

## Folders

- `ui/` is a copy of https://github.com/ggml-org/llama.cpp/tree/master/ui (MIT license, see `ui/LICENSE.llama.cpp`), taken at commit c3e91d6 (2026-12-04).
- `store/` is a small Python service, `chatstore`. It owns the SQLite database at `~/.margin/chats.db`; the UI talks to it instead of the browser database (`ui/apps/chat/src/lib/services/remote-db.ts`).
- `desktop/` and `desktop.sh` are the Electron app. See [Desktop app](DESKTOP.md).
- `run.sh` starts the store and llama-server together (with vision, the MTP drafter and the UI).
- `browser/` holds the hidden browser's daemon and page script. See [Browsers and computer control](BROWSER-AND-COMPUTER.md).
- Browser downloads: `desktop/browser/downloads.js` saves each under a random name in `<data>/cache/downloads-in/`; the store (`browser_files.py`) moves it into the chat's `work/downloads/` (or `<data>/browser-downloads/` for a tab no chat drove).
- `scripts/` holds `logs.py`, `memory.sh`, the release scripts, the type-check scripts and `ci/` (license, secret and svelte-check gates).

The desktop app is a window around the same chat app and runs no model. It starts whatever is not running, connects to what is, and a watchdog restarts a part that dies ([Desktop app](DESKTOP.md)).

## Diagrams

Nine pictures. Colours mean the same in all: terracotta is the main path, near-black a decision or guard, white an ordinary part, grey optional or on demand, a red triangle "can leave this Mac". Each is a PNG with its SVG linked, light only. Made in OpenPencil: edit the `.fig` file in `docs/diagrams/` and export again; never edit an SVG by hand (see [Diagram sources](diagrams/README.md) and [Development](DEVELOPMENT.md)).

### 1. System map

[![System map](images/arch-01-system-map.png)](images/arch-01-system-map.svg)

Three programs (window, store, model server) and the port each owns (`desktop/main.js`: `UI_URL` :8123, `STORE_URL` :8124; Phoenix :6026, SearXNG :8888). Docker parts and the macOS watcher start only when needed.

### 2. One message's journey

[![One message's journey](images/arch-02-message-journey.png)](images/arch-02-message-journey.svg)

From Send to the saved answer. The small loop on the right is a tool call: the model asks, the check runs, the tool runs, the result goes back. Code: `stores/chat/index.svelte.ts` (`sendMessage`), `services/chat.service.ts`, `stores/agentic/index.svelte.ts` (`executeAgenticLoop`). Detail: [ARCHITECTURE-MEMORY](ARCHITECTURE-MEMORY.md).

### 3. Tool approval

[![Tool approval](images/arch-03-tool-approval.png)](images/arch-03-tool-approval.svg)

The first gate that answers wins. The last step splits by kind of tool; the bottom cards are the same three answers (Ask, Inside the opened folder, Everything) for every kind. User-facing detail: [UI changes](UI-CHANGES.md), "Approve tool calls" and the signed-in browser section, and [Security](SECURITY.md).

### 4. Memory and compaction

[![Memory and compaction](images/arch-04-memory-compaction.png)](images/arch-04-memory-compaction.svg)

A long chat is folded into a summary, episode files and a ledger before it fills the window. Short version; the full table and folder layout are in [ARCHITECTURE-MEMORY](ARCHITECTURE-MEMORY.md).

### 5. Scheduled jobs

[![Scheduled jobs](images/arch-05-scheduled-jobs.png)](images/arch-05-scheduled-jobs.svg)

A job never runs until you approve its exact text. Then the store ticks, fires it when due, and the run ends as an update, a to-do, or a run you can open as a chat. More in [Scheduled jobs](SCHEDULED-JOBS.md).

### 6. Connectors and permissions

[![Connectors and permissions](images/arch-06-connectors-permissions.png)](images/arch-06-connectors-permissions.svg)

Each tool has one setting, a ceiling: a tool is usable only when both the job's signed access list and the setting allow it. Plan: `docs/plans/connectors.md`.

### 7. What stays on this Mac, and what can leave

[![What stays and what leaves](images/arch-07-stays-or-leaves.png)](images/arch-07-stays-or-leaves.svg)

Green checks stay here. Each red triangle can send words or requests out; the box says what switches it on.

### 8. Processes and restarts

[![Processes and restarts](images/arch-08-processes-restarts.png)](images/arch-08-processes-restarts.svg)

The store is its own program and can outlive the window. Top: what Cmd+Q stops. Middle: how Margin knows the model really works. Bottom: how the store comes back. More in [Desktop app](DESKTOP.md) and [Watcher](WATCHER.md).

### 9. Fixed code and the model's judgment

[![Fixed code and judgment](images/arch-09-code-vs-judgment.png)](images/arch-09-code-vs-judgment.svg)

The model proposes and fixed code decides. Left of the bar gives the same answer every time; right is what the model chooses.

## Selecting and asking

User-facing behaviour: [ASK](ASK.md) and [SECURITY](SECURITY.md). Structure, for finding the code:

- Cards live in `stores/ask.svelte.ts`, one list per chat (a new-chat draft key until the chat exists); pure list rules are in `utils/ask/list.ts`. A surface (file view, log) marks its text with `data-ask-part`, `data-ask-from`, `data-ask-title` and `data-ask-where`; `utils/selection/text-range.ts` turns a selection into an exact range and `services/ask.service.ts` adds the card. Send takes the cards once (`services/ask-send.ts`, called by the chat screen, not by resends) and `services/ask-parts.ts` turns them into the fenced block.
- Every surface (text, picture, PDF, Word file, live browser, whiteboard) adds its card through the same `addAskItem`.
- Pictures: `components/app/ask/AskPictureView.svelte`, `AskStage.svelte` (Area and Draw as fractions), `utils/picture/` (load, crop, cut). PDF: `components/app/side-panel/PdfViewer.svelte`, `utils/ask/pdf*.ts`, `services/ask-pdf.service.ts`. Word: `AskDocxViewer.svelte`, `utils/docx/` (zip, parse). The store serves `.docx` with its own content type (`store/src/chatstore/artifacts.py`).
- Marks: `AskMarks` (dashed box per line of words, or per area, page or drawing cut), `AskBubble` (numbered button at the right edge, stacked by `bubbleTops`), `AskWordMarks`. Colours: the `ask-mark` tokens in `semantic.css`.
- Area and Draw over words (S6): `AskPanelPicture.svelte` asks `window.desktop.capture.panel` (`desktop/capture.js`, IPC `desktop:capture-panel`, main window only) for a picture of the region, then reads the words under the box (`utils/ask/words-under.ts`, `words-changed.ts`, `panel-item.ts`).
- Live browser (slice 4): the page is a native view the chat page cannot read, so the desktop app reads it (`desktop/browser/ask.js`, one checker `pageWordsOf` shared with pins). Words arrive as `ask:words` (right-click item and Shift+Cmd+A). `services/ask-browser.service.ts` re-checks them (`utils/ask/web.ts`). An area or the whole page freezes the page (`markupCapture`) into `AskBrowserFrozen.svelte`.

## More

- [Memory and compaction map](ARCHITECTURE-MEMORY.md)
- [What we changed in the UI](UI-CHANGES.md)
- [Security and privacy](SECURITY.md)
- [Development](DEVELOPMENT.md)
