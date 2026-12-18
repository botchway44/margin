# @margin/agent-core

The pure parts of the Margin agent's loop: request shape, compaction math, prompt parts, the pins block, the loop guard and the notebook and `search_chats` formatters. No Svelte, no `$app`, no `#lib/*`, no browser globals, so it loads in plain Node. The chat app compiles it from source (`@margin/agent-core` alias in `apps/chat/vite.config.ts` and `tsconfig.json`); the old paths in the app re-export it. Plan: `docs/plans/agent-core-cli.md` (C-436).

Checks: `npm run check` (tsc), `npm test` (a boundary test fails on any forbidden import or global). The app side has `apps/chat/tests/unit/agent-core-node-import.test.ts`, which loads the modules in a real Node process.

## The request builder (`src/request/`, C-436 S3)

What the app sends the model, as functions that read nothing but their arguments. The app's `ChatService` calls them; the goldens (`apps/chat/tests/unit/request-golden*`, `desktop/test/golden/requests/`) pin the bytes.

| Function | Stage | In | Out |
|---|---|---|---|
| `normalizeRequest({branch, notes, pinsBuiltAt?})` | stored branch to request messages (text-only chats; the app converts attachments itself and calls `finishRequestMessages`) | `CoreMessage[]`, `RequestNotes` | `ApiChatMessageData[]` |
| `finishRequestMessages(converted, notes)` | drop empty system messages, drop half-written tool calls, `withNotes`, repair a trailing run of assistants | converted messages | request messages |
| `fitRequest(messages, {settings, windowTokens})` | shrink to 85% of the window (`fitToContext`); unchanged when the window is unknown or auto-compact is Off | | messages |
| `finalizeRequest({messages, options, tools, settings, windowTokens, visionInput?})` | one model call: fit, drop pictures for a blind model, write the body | | `ChatCompletionBody` |
| `buildChatBody`, `buildPreEncodeBody`, `withoutImages` | the pieces of the above (`preEncode` is the cache warm-up, `n_predict: 0`) | | |
| `apiOptionsFromSettings(settings, {effort, templateLevels})`, `thinkingOptions` | the saved settings to `ChatBodyOptions` (sampling fields, thinking) | prefs as saved | options |
| `withNotes`, `notePartsFor`, `isOwnSystemMessage`, `foldPinNotes`, `storedTextToApi`, `authHeaders`, `jsonHeaders` | notes, pin folding, one stored message, headers | | |

### Mapping to `margin-cli`'s `request-builder.ts` (builder B4)

`normalize(NormalizeInput)` is `normalizeRequest`; `finalize(FinalizeInput)` is `apiOptionsFromSettings` then `finalizeRequest`.

| B4 field | Core |
|---|---|
| `branch: CoreMessage[]` | `normalizeRequest({branch})`. `CoreMessage` has gained optional `pinDelta`, `pinSeen` (the pin note on a user message). |
| `notes: MemoryNotes` (`GET /api/memory`) | `RequestNotes.learning` = its `text`, `.folder` = its `folderText` |
| `pins: BlockPin[]` | `RequestNotes.pinned` = `pinsBlock(pins)` (the held block; the app keeps it fixed per chat and rebuilds it at a new chat and at a compaction). `pinsBuiltAt` stays unset in the CLI: no held block, so the pin notes stay in the messages. |
| (not in B4) default principles | `RequestNotes.fallback`: the text of `GET /api/defaults` |
| (not in B4) interactive-drawing text | `RequestNotes.explain`: the app's `EXPLAIN_INSTRUCTIONS` (`apps/chat/src/lib/explain/instructions.ts`). It is not in the core yet because it contains page code the boundary test forbids; **the CLI must pass the same text or the system prompt differs**. Left for the parity step. |
| connector notes | `RequestNotes.google`, `.jobConnectors`: `''` in the CLI (no connectors) |
| `windowTokens`, `settings` | `WindowLimit` (`windowTokens`, `settings`); `settings` is the prefs object as saved |
| `settings` (sampling, reasoning) | `apiOptionsFromSettings(settings, {effort, templateLevels})`; the CLI chooses `effort` (the app resolves it from the model and the chat's preference) |
| `model?` | `ChatBodyOptions.model`; `stream` is also set there (the app: `true`, plus `timings_per_token`) |
| `tools: ToolDefinition[]` | `ChatBodyTool[]` (the harness's `ToolDefinition` fits as it is). In `normalize` the app does not look at the tool list: half-written tool calls are dropped whatever the tools are, so B4's "repaired against them" has no counterpart. |
| `today` | no counterpart: the app's request has no date line of its own |
| `Message` (harness) | `ApiChatMessageData`: same `role`, `content`, `tool_calls`, `tool_call_id`, `reasoning_content`; the adapter converts. |
| `ChatRequestBody` | `ChatCompletionBody`: the same JSON; typed fields instead of an index signature |

Not in the core, on purpose: converting attachments (pictures, files, audio need the page), the connector notes, the held pins block's storage, and the transport (`fetch`, headers other than `jsonHeaders`, stream state).

`fitToContext` still keeps its remembered stubs in module state (below): the one place the request path is not a pure function of its arguments.

## Known follow-up: module-level mutable state

`pageTokenScale` in `src/token-scale.ts` and the folder maps in `src/episodes-dir.ts` are module-level state, which plan section 2 bans in the core. They moved as they were (no logic change in the move) and become session fields in a later step. Tracked on board line C-437.
