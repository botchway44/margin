# How Margin is put together

What is in each folder of the repo, and how the parts work together.

Back to the [README](../README.md) or the [docs index](README.md).

## What it is

Margin starts from the llama.cpp chat UI. We changed it so your chats are saved in a SQLite database on your disk, instead of inside the browser.

We use it as a learning chat. Later it can be the front end for tools such as email and a better PDF reader.

## Folders

- `ui/` is a copy of https://github.com/ggml-org/llama.cpp/tree/master/ui (MIT license, see `ui/LICENSE.llama.cpp`), taken at commit c3e91d6 (2026-12-04).
- `store/` is a small Python service called `chatstore`. It owns the SQLite database at `~/.margin/chats.db`. The UI talks to it instead of the browser database (`ui/apps/chat/src/lib/services/remote-db.ts`).
- `desktop/` and `desktop.sh` are the Electron app. See [Desktop app](DESKTOP.md).
- `run.sh` starts the store and llama-server together (with vision, the MTP drafter and the UI).
- `browser/` holds the hidden browser's daemon and page script. See [Browsers and computer control](BROWSER-AND-COMPUTER.md).
- Browser downloads: `desktop/browser/downloads.js` saves each one under a random name in `<data>/cache/downloads-in/`; the store (`browser_files.py`) moves it into the chat's `work/downloads/` (or `<data>/browser-downloads/` for a tab no chat drove).
- `scripts/` holds `logs.py`, `memory.sh`, the release scripts (`release.sh`, `release_scan.py`), the type-check scripts (`typecheck.sh`, `typecheck-store.sh`) and `ci/` (license, secret and svelte-check gates).

## How the parts talk

- The UI talks to the store, not to the browser database. The store owns `~/.margin/chats.db` (`ui/apps/chat/src/lib/services/remote-db.ts`).
- The desktop app is a window around the same chat app. It does not run a model itself. It starts whatever is not running (the model, the chat store, or both through `run.sh`) and connects to what is, and a watchdog starts a part again if it dies while the app runs. See [Desktop app](DESKTOP.md).
- `run.sh` starts the store and llama-server together.

## Diagrams

Nine pictures explain how Margin works. Each has two or three sentences on what to look for, and a short list of where in the code it comes from. Colours and shapes mean the same thing in all of them: terracotta is the main path, near-black is a decision or a guard, white is an ordinary part, grey is optional or on demand, and a red triangle means "can leave this Mac". Every picture is a PNG you can open at full size, with its SVG linked. They are light only. They are made in OpenPencil: open the `.fig` file in `docs/diagrams/`, edit, and export again; never edit an SVG by hand (see [Diagram sources](diagrams/README.md) and [Development](DEVELOPMENT.md)).

### 1. System map

[![System map](images/arch-01-system-map.png)](images/arch-01-system-map.svg)

Look for the three programs (window, store, model server) and which port each one owns. Docker parts and the macOS watcher sit below them, and start only when needed.

Where in the code: `desktop/main.js` (`UI_URL` :8123, `STORE_URL` :8124, `startServers`), `run.sh` (ports, `ONLY=`, summary model), `store/src/chatstore/{schedule,folderguard,model_health,sandbox,browser,egress_proxy,ondemand}.py`, `store/src/chatstore/connectors/`, `desktop/services/controller.js` (Phoenix :6026, SearXNG :8888), `desktop/browser/controller.js`, `desktop/schedule/bridge.js`, `store/src/chatstore/launchagent.py`.

### 2. One message's journey

[![One message's journey](images/arch-02-message-journey.png)](images/arch-02-message-journey.svg)

Follow the terracotta boxes from Send to the saved answer. The small loop on the right is a tool call: the model asks, the check runs, the tool runs, and the result goes back to the model.

Where in the code: `ui/apps/chat/src/lib/stores/chat/index.svelte.ts` (`shouldAutoCompact`, `sendMessage`), `services/chat.service.ts` (request building), `stores/agentic/index.svelte.ts` (`executeAgenticLoop`, `executeTool`, `dispatchTool`), `services/remote-db.ts` and `services/notebook.service.ts` (saving). Detail in [ARCHITECTURE-MEMORY](ARCHITECTURE-MEMORY.md).

### 3. Tool approval

[![Tool approval](images/arch-03-tool-approval.png)](images/arch-03-tool-approval.svg)

Read it from the top. The first gate that answers wins. The last step splits by kind of tool, and the cards at the bottom are the same three answers for every kind.

Where in the code: `stores/agentic/index.svelte.ts` (`blockedPrivate`, loop guard, `guardCall`, `executeTool`), `utils/tool-approval.ts` (Ask, Inside the opened folder, Everything), `utils/signed-in-access.ts`, `store/src/chatstore/folderguard.py`, `store/src/chatstore/connectors/permissions.py`. User-facing detail: [UI changes](UI-CHANGES.md), "Approve tool calls" and the signed-in browser section, and [Security](SECURITY.md).

### 4. Memory and compaction

[![Memory and compaction](images/arch-04-memory-compaction.png)](images/arch-04-memory-compaction.svg)

A long chat is folded into three things (a summary, episode files and a ledger) before it fills the window. This is the short version. The full table with code names is [ARCHITECTURE-MEMORY](ARCHITECTURE-MEMORY.md), with the folder layout.

Where in the code: `ui/lib/agent-core/src/compaction.ts`, `ui/lib/agent-core/src/constants/compaction.ts`, `store/src/chatstore/{summarize,providers,episodes,ledger,notebook}.py`.

### 5. Scheduled jobs

[![Scheduled jobs](images/arch-05-scheduled-jobs.png)](images/arch-05-scheduled-jobs.svg)

A job never runs until you approve its exact text. After that the store ticks, fires the job when it is due, and the run ends as an update, a to-do, or a run you can open as a chat. The grey row is what happens when a run cannot happen. More in [Scheduled jobs](SCHEDULED-JOBS.md).

Where in the code: `store/src/chatstore/{schedule,approval,agent_run,model_gate,runchat,updates,catchup}.py`, `desktop/schedule/`.

### 6. Connectors and permissions

[![Connectors and permissions](images/arch-06-connectors-permissions.png)](images/arch-06-connectors-permissions.svg)

The page lists services and checks their health. Each tool has one setting, and the setting is a ceiling: a tool is usable only when the job's signed access list and the setting both allow it.

Where in the code: `store/src/chatstore/connectors/{health,permissions,base}.py`, `ui/apps/chat/src/lib/utils/connector-entries.ts` (the six words and their shapes), `docs/plans/connectors.md`.

### 7. What stays on this Mac, and what can leave

[![What stays and what leaves](images/arch-07-stays-or-leaves.png)](images/arch-07-stays-or-leaves.svg)

Green checks stay here. Each red triangle can send words or requests out, and the box says what switches it on.

Where in the code: `store/src/chatstore/{providers,consolidate,webtools,egress_proxy,google,traces,privacy}.py`, `store/src/chatstore/toolsources/mcp.py`, `desktop/browser/controller.js`.

### 8. Processes and restarts

[![Processes and restarts](images/arch-08-processes-restarts.png)](images/arch-08-processes-restarts.svg)

The store is its own program and can outlive the window. The top shows what Cmd+Q stops, the middle how Margin knows the model really works, the bottom how the store comes back. More in [Desktop app](DESKTOP.md) and [Watcher](WATCHER.md).

Where in the code: `desktop/main.js` (`startServers`, `stopServers`, `before-quit`), `desktop/store-keeper.js` (the watchdog), `desktop/services/controller.js` (`stopStore`, `dispose`), `desktop/stale.js`, `store/src/chatstore/{model_health,instance,launchagent}.py`.

### 9. Fixed code and the model's judgment

[![Fixed code and judgment](images/arch-09-code-vs-judgment.png)](images/arch-09-code-vs-judgment.svg)

The model proposes and fixed code decides. Left of the bar is what gives the same answer every time; right is what the model chooses.

Where in the code: the file named in each box.

## Selecting and asking

Cards live in `stores/ask.svelte.ts`, one list for each chat (a new-chat draft key until the chat exists); the pure list rules are in `utils/ask/list.ts`. A surface (a file view, a log) marks its text with `data-ask-part`, `data-ask-from`, `data-ask-title` and `data-ask-where`; `utils/selection/text-range.ts` turns a selection into an exact range, and `services/ask.service.ts` adds the card. Send takes the cards once (`services/ask-send.ts`, called by the chat screen, not by resends) and the request builder turns them into the fenced block in `services/ask-parts.ts`. Pictures: `components/app/ask/AskPictureView.svelte` opens a picture once (`utils/picture/load.ts`, caps from its first bytes in `image-header.ts`), `AskStage.svelte` takes Area and Draw as fractions (`utils/picture/crop.ts`), `utils/picture/cut.ts` makes the PNG from the picture's own pixels, and `services/ask-picture.service.ts` adds the card through the same `addAskItem` as words. A PDF page is a surface too: the viewer (`components/app/side-panel/PdfViewer.svelte`) marks the page's text layer with `data-ask-part` and `data-ask-page`, and `AskPdfTools` and the shared `AskStage` (the same stage pictures use, here over the page's canvas, in fractions of the page) give Select / Area / Draw / Ask about this page. Every surface draws its marks with the same two components: `AskMarks` (a dashed box per line of words from `utils/ask/line-rects.ts`, or per area, page or drawing cut; strokes solid) and `AskBubble` (the numbered button at the right edge, stacked by `bubbleTops`); `AskWordMarks` measures stored word offsets into those boxes beside the part (never inside it, so the part's text stays the file's). The colours are the `ask-mark` tokens in `semantic.css`. The pure rules (boxes as fractions of the page, picture size and the caps) are `utils/ask/pdf.ts` and `pdf-words.ts`; pdf.js work is `pdf-open.ts` (opened with nothing it asks for) and `pdf-render.ts`; the card is made by `services/ask-pdf.service.ts` through the same `addAskItem` as words. A Word file is a surface too: `components/app/ask/AskDocxViewer.svelte` fetches the bytes (capped, `utils/docx/load.ts`), `utils/docx/zip.ts` reads the two parts it needs from the zip with declared-size and CRC checks, `utils/docx/parse.ts` makes plain-text paragraphs (no HTML), and `AskDocxView.svelte` draws them as one `data-ask-part` with `data-para` and `data-ask-heading`, so the shared selection helper gives paragraphs and the heading above (`place.ts`). The store serves `.docx` with its own content type (`store/src/chatstore/artifacts.py`). Area and Draw over words (S6): `components/app/ask/AskPanelPicture.svelte` wraps a text file, a Word file or a log; choosing Area or Draw asks `window.desktop.capture.panel` (`desktop/capture.js`, over IPC `desktop:capture-panel`, main window only) for a picture of the region, lays it over the words under the same `AskStage`, cuts the card's picture with `utils/picture/cut.ts`, and reads the words under the box from the page (`utils/ask/words-under.ts`, which reads the cells whose rectangles meet the box in a table; `utils/ask/words-changed.ts` decides whether a DOM change touched the words and so drops the still; then `utils/ask/panel-item.ts` adds quote and place) before `services/ask-picture.service.ts` adds the card through `addAskItem`.  See [ASK](ASK.md) and [SECURITY](SECURITY.md).

The live browser (slice 4): the page is a native view the chat page cannot read, so the desktop app does the reading (`desktop/browser/ask.js`, one checker `pageWordsOf` shared with pins). Words arrive as `ask:words` (the right-click item and Shift+Cmd+A with the page focused) ; the bar is two compact rows (`components/app/side-panel/browser/`: tabs, then Back/Forward/Reload, the address box with the star, the arrow button that opens the ask toolbar and More, whose last row is Signed-in sites (n); `utils/browser-chrome-layout.ts` says what moves into More in a narrow panel). `services/ask-browser.service.ts` checks the words again (`utils/ask/web.ts`) before `addAskItem`. An area or the whole page freezes the page (`markupCapture`) into `components/app/ask/AskBrowserFrozen.svelte`, which reuses `AskPictureView` and `AskStage` with a `words` hook that asks the page for the words under a box.

## More

- [Memory and compaction map](ARCHITECTURE-MEMORY.md): what Margin remembers, when, with which model, where it is stored, with code references.

- [What we changed in the UI](UI-CHANGES.md)
- [Security and privacy](SECURITY.md)
- [Development](DEVELOPMENT.md)
