# @margin/agent-core

The pure parts of the Margin agent's loop: request shape, compaction math, prompt parts, the pins block, the loop guard and the notebook and `search_chats` formatters. No Svelte, no `$app`, no `#lib/*`, no browser globals, so it loads in plain Node. The chat app compiles it from source (`@margin/agent-core` alias in `apps/chat/vite.config.ts` and `tsconfig.json`); the old paths in the app re-export it. Plan: `the agent-core-cli plan (not in this repo)` (C-436).

Checks: `npm run check` (tsc), `npm test` (a boundary test fails on any forbidden import or global). The app side has `apps/chat/tests/unit/agent-core-node-import.test.ts`, which loads the modules in a real Node process.

## The request builder (`src/request/`, C-436 S3)

What the app sends the model, as functions that read nothing but their arguments. The app's `ChatService` calls them; the goldens (`apps/chat/tests/unit/request-golden*`, `desktop/test/golden/requests/`) pin the bytes.

| Function | What it does |
|---|---|
| `normalizeRequest({branch, notes, pinsBuiltAt?})` | stored branch to request messages (text-only chats; the app converts attachments itself and calls `finishRequestMessages`) |
| `finishRequestMessages(converted, notes)` | drop empty system messages and half-written tool calls, `withNotes`, repair a trailing run of assistants |
| `repairForSend(messages)` | the same repairs without the notes, for a request built once and carried on |
| `fitRequest(messages, {settings, windowTokens})` | shrink to 85% of the window (`fitToContext`); unchanged when the window is unknown or auto-compact is Off |
| `finalizeRequest({messages, options, tools, settings, windowTokens, visionInput?})` | one model call: fit, drop pictures for a blind model, write the body (`ChatCompletionBody`) |
| `buildChatBody`, `toPreEncodeBody`, `withoutImages` | the pieces of the above (`preEncode` is the cache warm-up, `n_predict: 0`) |
| `apiOptionsFromSettings(settings, {effort, templateLevels})`, `thinkingOptions` | saved settings to `ChatBodyOptions` |
| `withNotes`, `notePartsFor`, `isOwnSystemMessage`, `foldPinNotes`, `storedTextToApi`, `authHeaders`, `jsonHeaders` | notes, pin folding, one stored message, headers |

### Mapping to `margin-cli`'s `request-builder.ts` (builder B4)

`normalize(NormalizeInput)` is `normalizeRequest`; `finalize(FinalizeInput)` is `apiOptionsFromSettings` then `finalizeRequest`. B4's `real-builder.ts` (`createRealBuilder`) does exactly this:

| B4 field | Core |
|---|---|
| `branch: CoreMessage[]` | `normalizeRequest({branch})`. Text only: a message with `extra` makes it throw, naming the message id. `CoreMessage` has optional `pinDelta`, `pinSeen`. |
| `notes: MemoryNotes` (`GET /api/memory`) | `RequestNotes.learning` = its `text` (`''` when `learningMemory` is false), `.folder` = its `folderText` |
| `pinned: string` (the CLI's held pins block, built once) | `RequestNotes.pinned`, as is, like the app's `heldPinsBlock(conv)`. Not rebuilt per call. |
| `pinsBuiltAt?: number` | wrapped as `(conv) => conv === conversationId ? builtAt : undefined`. With it set, and the block built after the last compaction node, the pin notes of steps before the compaction leave the messages (the block holds them). **Left unset, stored pin deltas stay in the messages: right only while the block has not been rebuilt since the compaction.** A caller that rebuilds the block after a compaction must pass the time, or those pins are told twice. |
| default principles (`GET /api/defaults`) | `RequestNotes.fallback` (`RealBuilderOptions.principles`) |
| interactive-drawing text | `RequestNotes.explain` = `EXPLAIN_INSTRUCTIONS` (`src/request/explain.ts`); the text is data in `explain-instructions.json` because it holds page code the boundary test forbids in a `.ts` file. App and CLI share it. |
| connector notes | `RequestNotes.google`, `.jobConnectors`: `''` (no connectors) |
| `windowTokens`, `settings` | `WindowLimit` (only `compactionAuto` and `compactionAutoAt` are read, so the whole saved object may be passed); sampling and reasoning via `apiOptionsFromSettings(settings, {effort, templateLevels})`, the caller chooses `effort` |
| `model?` | `ChatBodyOptions.model`; `stream: true` and `timings_per_token: true` are set there too, as the app does |
| `tools: ToolDefinition[]` | `ChatBodyTool[]`. `normalize` does not look at the tool list: half-written tool calls are dropped whatever the tools are. |
| `today` | removed: the app's request has no date line. `get_datetime` (`src/get-datetime.ts`) is the app's way to a date; the CLI answers it from `--date`. |
| `Message` (harness), `ChatRequestBody` | `ApiChatMessageData` (same fields; `convert.ts` converts), `ChatCompletionBody` (same JSON, typed fields) |

Not in the core, on purpose: converting attachments (pictures, files, audio need the page), the connector notes, the held pins block's storage, and the transport (`fetch`, headers other than `jsonHeaders`, stream state).

`fitToContext` still keeps its remembered stubs in module state (below): the one place the request path is not a pure function of its arguments.

## Known follow-up: module-level mutable state

`pageTokenScale` in `src/token-scale.ts` and the folder maps in `src/episodes-dir.ts` are module-level state, which plan section 2 bans in the core. They moved as they were and become session fields later. Tracked on board line C-437.

## The tool seam (`src/tools/`, `folder-scope.ts`, `live-paths.ts`, `held-pins.ts`; C-436 W0, W1)

One implementation of what a tool does, called by the app and by `margin-cli` (the agent-core-cli-tools plan (not in this repo)). Nothing here imports a global: the network, disk and storage are ports the client fills.

| Piece | What | App side | CLI side |
|---|---|---|---|
| `ToolExecutor`, `ToolRegistry`, `PolicyGroup` | one tool: definition (null when the server sends it), `execute(args, ctx)`, group, `needsPage`, `needsDesktop`, `need` | | |
| `PagePort`, `DesktopPort` | what only the page or desktop app can do; optional | filled from the DOM and `window.desktop` (later steps) | the registry refuses a tool whose port is missing with `refusalText` and its code never runs. **Not wired yet:** margin-cli still refuses through the harness's unknown-tool answer, rewritten with the same `refusalText` and `needFor` |
| `LlamaPorts`, `StorePorts`, `HttpPorts` | fetch, llama-server address and headers, store address, page token, run log | `services/http-ports.ts` | `tools/ports.ts`, `StoreHttp.storePorts()` |
| `postServerTool`, `runServerTool`, `toolOutputOf`, `listServerTools`, `serverToolExecutors` | `POST /tools` for read_file, write_file, edit_file, grep_search, file_glob_search, exec_shell_command (when llama-server serves it), get_info; `x-tool-cwd`, `X-Conversation-Id`, `x-resp-type` | `ToolsService` (a refused request throws `ApiError`) | `runServerTool` (a refused request is an error text) |
| `runOutputRead`, `outputReadExecutor` | `output_read` against the store, page token, one retry after a 403 | `executeOutputTool` | `createRunTools` |
| `folder-scope.ts` | the private-path rule (`blockedPrivatePaths`), the outside-the-folder scan (`outsidePaths`), `normalizeFolderPath`, `isInside` | `utils/folder-scope.ts` re-exports it | same |
| `live-paths.ts` | `PathResolver` (the disk), `blockedPrivatePathsResolved` (typed path AND where the disk leads it), `blockedLivePaths` | no resolver: the store's folder guard does this | `fsPaths` in `guard.ts` |
| `held-pins.ts` | `HeldPins` over `PinsSource` and `HeldStorage`, `heldEvictions`, `heldBaseline`, `pinNoteSince`, `heldStoreSize` | `services/pins.service.ts` (appStorage) | `src/pins.ts` (the store's prefs route) |
