# @margin/agent-core

The pure parts of the Margin agent's loop: request shape, compaction math, prompt parts, the pins block, the loop guard and the notebook and `search_chats` formatters. No Svelte, no `$app`, no `#lib/*`, no browser globals, so it loads in plain Node. The chat app compiles it from source (`@margin/agent-core` alias in `apps/chat/vite.config.ts` and `tsconfig.json`); the old paths in the app re-export it. Plan: `the agent-core-cli plan (not in this repo)` (C-436).

Checks: `npm run check` (tsc), `npm test` (a boundary test fails on any forbidden import or global). The app side has `apps/chat/tests/unit/agent-core-node-import.test.ts`, which loads the modules in a real Node process.

## The request builder (`src/request/`, C-436 S3)

What the app sends the model, as functions that read nothing but their arguments. The app's `ChatService` calls them; the goldens (`apps/chat/tests/unit/request-golden*`, `desktop/test/golden/requests/`) pin the bytes.

| Function | Stage | In | Out |
|---|---|---|---|
| `normalizeRequest({branch, notes, pinsBuiltAt?})` | stored branch to request messages (text-only chats; the app converts attachments itself and calls `finishRequestMessages`) | `CoreMessage[]`, `RequestNotes` | `ApiChatMessageData[]` |
| `finishRequestMessages(converted, notes)` | drop empty system messages, drop half-written tool calls, `withNotes`, repair a trailing run of assistants | converted messages | request messages |
| `repairForSend(messages)` | the repairs without the notes (empty system messages, half-written tool calls, trailing assistants): a request built once and carried on goes through it before each send | request messages | request messages |
| `fitRequest(messages, {settings, windowTokens})` | shrink to 85% of the window (`fitToContext`); unchanged when the window is unknown or auto-compact is Off | | messages |
| `finalizeRequest({messages, options, tools, settings, windowTokens, visionInput?})` | one model call: fit, drop pictures for a blind model, write the body | | `ChatCompletionBody` |
| `buildChatBody`, `toPreEncodeBody`, `withoutImages` | the pieces of the above (`preEncode` is the cache warm-up, `n_predict: 0`) | | |
| `apiOptionsFromSettings(settings, {effort, templateLevels})`, `thinkingOptions` | the saved settings to `ChatBodyOptions` (sampling fields, thinking) | prefs as saved | options |
| `withNotes`, `notePartsFor`, `isOwnSystemMessage`, `foldPinNotes`, `storedTextToApi`, `authHeaders`, `jsonHeaders` | notes, pin folding, one stored message, headers | | |

### Mapping to `margin-cli`'s `request-builder.ts` (builder B4)

`normalize(NormalizeInput)` is `normalizeRequest`; `finalize(FinalizeInput)` is `apiOptionsFromSettings` then `finalizeRequest`. B4's `real-builder.ts` (`createRealBuilder`) does exactly this; the table says what it feeds in.

| B4 field | Core |
|---|---|
| `branch: CoreMessage[]` | `normalizeRequest({branch})`. Text only: a message with `extra` makes it throw, naming the message id (the app converts attachments itself and calls `finishRequestMessages`). `CoreMessage` has optional `pinDelta`, `pinSeen` (the pin note on a user message). |
| `notes: MemoryNotes` (`GET /api/memory`) | `RequestNotes.learning` = its `text` (`''` when the setting `learningMemory` is false), `.folder` = its `folderText` |
| `pinned: string` (the CLI's held pins block, built once) | `RequestNotes.pinned`, as it is: the held block, like the app's `heldPinsBlock(conv)`. Not rebuilt per call. |
| `pinsBuiltAt?: number` (when that block was built) | wrapped as `(conv) => conv === conversationId ? builtAt : undefined` for the core's `pinsBuiltAt`. With it set, and the block built after the last compaction node, the pin notes of the steps before the compaction leave the messages (the block holds them). **Left unset, the stored pin deltas stay in the messages: right only while the block has not been rebuilt since the compaction.** A caller that rebuilds the block after a compaction must pass the time, or those pins are told twice. |
| default principles (`GET /api/defaults`) | `RequestNotes.fallback` (`RealBuilderOptions.principles`) |
| interactive-drawing text | `RequestNotes.explain` = `EXPLAIN_INSTRUCTIONS`, exported by the core (`src/request/explain.ts`); the text is data in `explain-instructions.json` because it holds page code the boundary test forbids in a `.ts` file. App and CLI share this one definition. |
| connector notes | `RequestNotes.google`, `.jobConnectors`: `''` (no connectors) |
| `windowTokens`, `settings` | `WindowLimit`: `windowTokens`, and `settings` (only `compactionAuto` and `compactionAutoAt` are read, so the whole saved object may be passed) |
| `settings` (sampling, reasoning) | `apiOptionsFromSettings(settings, {effort, templateLevels})`; the caller chooses `effort` (the app resolves it from the model and the chat's preference) |
| `model?` | `ChatBodyOptions.model`; `stream: true` and `timings_per_token: true` are also set there, as the app's `getApiOptions` does |
| `tools: ToolDefinition[]` | `ChatBodyTool[]` (the harness's `ToolDefinition` fits as it is). `normalize` does not look at the tool list: half-written tool calls are dropped whatever the tools are. |
| `today` | removed from the interface: the app's request has no date line. `get_datetime` (definition and answer text in `src/get-datetime.ts`) is the app's way to a date; the CLI answers it from `--date`. |
| `Message` (harness) | `ApiChatMessageData`: same `role`, `content`, `tool_calls`, `tool_call_id`, `reasoning_content`; `convert.ts` converts. |
| `ChatRequestBody` | `ChatCompletionBody`: the same JSON; typed fields instead of an index signature |

Not in the core, on purpose: converting attachments (pictures, files, audio need the page), the connector notes, the held pins block's storage, and the transport (`fetch`, headers other than `jsonHeaders`, stream state).

`fitToContext` still keeps its remembered stubs in module state (below): the one place the request path is not a pure function of its arguments.

## Known follow-up: module-level mutable state

`pageTokenScale` in `src/token-scale.ts` and the folder maps in `src/episodes-dir.ts` are module-level state, which plan section 2 bans in the core. They moved as they were (no logic change in the move) and become session fields in a later step. Tracked on board line C-437.

## The tool seam (`src/tools/`, `folder-scope.ts`, `live-paths.ts`, `held-pins.ts`; C-436 W0, W1)

One implementation of what a tool does, called by the app and by `margin-cli` (the agent-core-cli-tools plan (not in this repo)). Nothing here imports a global: the network, the disk and the storage are ports the client fills.

| Piece | What | App side | CLI side |
|---|---|---|---|
| `ToolExecutor`, `ToolRegistry`, `PolicyGroup` | one tool: definition (null when the server sends it), `execute(args, ctx)`, group, `needsPage`, `needsDesktop`, `need` | | |
| `PagePort`, `DesktopPort` | what only the page or the desktop app can do; optional | filled from the DOM and `window.desktop` (later steps) | the registry refuses a tool whose port is missing with `refusalText` (naming the missing port) and its code never runs. **Not wired yet:** margin-cli still refuses through the harness's unknown-tool answer, rewritten with the same `refusalText` and `needFor` |
| `LlamaPorts`, `StorePorts`, `HttpPorts` | fetch, llama-server address and headers, store address, page token, run log | `services/http-ports.ts` | `tools/ports.ts`, `StoreHttp.storePorts()` |
| `postServerTool`, `runServerTool`, `toolOutputOf`, `listServerTools`, `serverToolExecutors` | `POST /tools` for read_file, write_file, edit_file, grep_search, file_glob_search, exec_shell_command (when llama-server serves it), get_info; `x-tool-cwd`, `X-Conversation-Id`, `x-resp-type` | `ToolsService` (a refused request is thrown as `ApiError`, as before) | `runServerTool` (a refused request is an error text) |
| `runOutputRead`, `outputReadExecutor` | `output_read` against the store, page token, one retry after a 403 | `executeOutputTool` | `createRunTools` |
| `folder-scope.ts` | the private-path rule (`blockedPrivatePaths`), the outside-the-folder scan (`outsidePaths`), `normalizeFolderPath`, `isInside` | `utils/folder-scope.ts` re-exports it | same functions |
| `live-paths.ts` | `PathResolver` (the disk), `blockedPrivatePathsResolved` (typed path AND where the disk leads it), `blockedLivePaths` | no resolver: the store's folder guard does this for the app | `fsPaths` in `guard.ts` |
| `held-pins.ts` | `HeldPins` over `PinsSource` and `HeldStorage`, `heldEvictions`, `heldBaseline`, `pinNoteSince`, `heldStoreSize` | `services/pins.service.ts` (appStorage) | `src/pins.ts` (the store's prefs route) |
