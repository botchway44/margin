# Agent loop core and a headless CLI that uses it (C-436)

Status: plan, nothing built. Board line C-436. Feeds the LongMemEval end-to-end benchmark (`docs/plans/memory-e2e-longmemeval.md`, branch `feature/retrieval-bench`), whose Python harness differs from the app in 8 ways (its section 1, D1 to D8).

Owner, 2026-12-17: "build the CLI that works like the UI and uses the UI tools too ... duplication but then we have a reliable way to test it"; "we can refine or rewrite it properly so we can reuse it for the CLI"; "this is why we need to rebuild the agent's loop so the CLI can reuse its parts"; "the CLI would start with the memory-relevant subset (notebook, search_chats, files, pins, memory notes) and refuse the rest explicitly"; "test it on the real stack".

Evidence rule: `file:line` is `origin/main` at 185ea056 unless said otherwise. **[probed]** = imported in a scratch Node + tsx probe on this Mac today (section 1b); **[read]** = read in the code, not run; **[not verified]** = could not check, with the reason.

## 0. Headline

1. **The loop itself is already framework-free.** The turn loop (stream a turn, collect tool calls, run them, turn limit, timeouts) is `@ggml-org/llama-harness` in `ui/lib/harness/src/harness.ts` (494 lines), with an injected `InferenceClient` and `Tool[]` (`ui/lib/harness/src/types.ts:137-224`). It imports cleanly in plain Node [probed]. The agentic store is already an adapter around it (`stores/agentic/index.svelte.ts:860-902`).
2. **What is tangled is everything around the loop**: the request (notes, pins block, tool list, trimming: `services/chat.service.ts:176-199,1027-1076,1404-1518`), the tool gate (`stores/agentic/index.svelte.ts:1070-1482`), compaction (`stores/chat/index.svelte.ts:367-435,1956-1999,2060-2330`) and the after-reply hooks (`stores/chat/index.svelte.ts:1419-1428`). Those read Svelte stores, `toast`, `import.meta.env` and module-level singletons.
3. **Many "pure" utils fail in Node only because of two barrel files.** `#lib/enums/index.ts` pulls `@ggml-org/llama-ui/models`, whose index exports `.svelte` components; `#lib/constants/index.ts` pulls icon packages and the voice and Hugging Face libraries. With those satisfied, `compaction.ts`, `context-fit.ts`, `midrun-compaction.ts`, `memory-budget.ts`, `search-chats.ts`, `notebook-tool.ts` load fine [probed]. Narrowing those imports is the first, smallest step.

**Recommended:** build a new framework-free package `ui/lib/agent-core` (`@margin/agent-core`) ON TOP of the harness (the harness is upstream ggml-org code: do not fork it). Order: characterization goldens first (S0), barrel narrowing (S1), move the pure modules (S2), extract the request builder (S3, HIGH), then **ship CLI v0** (S4) using the harness + the core request builder + core compaction math, guarded by the parity test (S5). Only then converge the UI onto the core for compaction, the tool gate and the turn session (S6 to S8, all HIGH). The benchmark gets a parity-tested CLI after about 6 to 9 builder days [estimate], and the riskier UI refactors happen later behind the same goldens.

**Same pattern elsewhere (there are already four loops).** (1) the UI loop above; (2) `store/src/chatstore/agent_run.py` (scheduled jobs, 374 lines); (3) `store/src/chatstore/agent_cli.py` ("Margin's agent from the command line", one folder, server tools, own compactor `agent_compact.py`, 246 lines); (4) the benchmark harness `store/tests/memeval/`. The new CLI must replace (4) for the benchmark, not become a fifth. (2) and (3) are Python by rule (store is stdlib Python, `AGENTS.md:67`) and serve other jobs; this plan leaves them and opens an issue for each to share the core's prompts later (question 4). Also: `ui/apps/chat/bin/cli.js` is already a CLI named `llama-chat` (a static file server, `cli/server.js:1-10`); the new CLI needs another name.

## 1. Map of one user turn today

### 1a. Stages

Paths under `ui/apps/chat/src/lib/` unless the path says otherwise.

| # | Stage | Where | Reads / writes | Browser, Svelte or Electron ties | Store / server endpoints |
|---|---|---|---|---|---|
| 1 | Send pressed; steering or queue if busy | `stores/chat/index.svelte.ts:913-934` | active chat, agentic session | `conversationsStore`, `agenticStore` runes | none |
| 2 | Auto-compact check before the send | `:939-950`, `shouldAutoCompact` `:1964-1999`, `estimateBranchTokens` `:1770-1780` | branch since last compaction, notes length, `tokenScale()` | `settingsStore`, `serverStore.contextSize`; token scale is a module singleton (`utils/token-scale.ts:14-25`) | `GET /api/memory?conv=` (via `ensureLearningMemory`, `services/learning-memory.ts:122-131,195`); `GET /api/conversations/<id>/messages` (branch) |
| 3 | Compaction (when 2 says yes) | `compactConversation` `:367-435`, `summarizeIntoNode` `:2065-2330` | cut by `compactionCut` (`utils/compaction.ts:201`), earlier notes, summary input cut `fitForSummary` (`utils/context-fit.ts:190`) | settings, streaming state, toasts | `POST /api/summarize` (`services/summary.ts:33`) or the chat model; node saved via `DatabaseService`; `POST /api/episodes` (`services/episodes.ts:52`); then `GET /api/memory`, `GET /api/pins` (rebuild held pins, `services/pins.service.ts:439`); `POST /api/episodes/consolidate` only if `compactionMergeWithClaude` (`:2309-2312`, `services/episode-merge.ts:24`) |
| 4 | New chat: root, system message, cwd note | `:973-1013` | settings `systemMessage` | settings store | messages put |
| 5 | User message with pin delta | `:1015-1028`, `takePinDelta` (`services/pins.service.ts:518`) | held pins snapshot vs store pins | held block kept in prefs via `appStorage` (`services/app-storage.ts:1-14`) | `GET /api/pins?conv=`, `POST /api/prefs` |
| 6 | Branch cut at last compaction; flow start | `streamChatCompletion` `:1193-1198,1496-1508` | branch | router model load, abort controller | none |
| 7 | Tool list | `agenticStore.toolsFor` (`stores/agentic/index.svelte.ts:1726-1757`), `toolsStore.getEnabledToolsForLLM` (`stores/tools.svelte.ts:343-390`) | server tools sorted, then in-page tools sorted, MCP, custom; frozen per chat (`utils/frozen-tools.ts:1-6`) | `toolsStore`, `mcpStore` runes | llama-server `GET /tools` |
| 8 | Request messages | `ChatService.normalizeMessagesForApi` (`services/chat.service.ts:1027-1076`): `foldPinNotes`, convert, drop empty system, `dropIncompleteToolCalls`, `withLearningNotes` (principles, explain text, me/ notes, folder, connector hints, held pins block: `:148-199`), `repairTrailingAssistants`, `fitToContext` | held notes and pins | `settingsStore`, `serverStore`, `modelsStore` (vision/audio) | none (all held) |
| 9 | Mid-run compaction (inside a run) | `MidRunCompactor` wired at `stores/agentic/index.svelte.ts:267-294`, applied per model call `:1615-1617` | run messages, window | `toast`, `serverStore` | `POST /api/summarize`; saved state via `chatStoreMidRun` |
| 10 | Request body and call | `ChatService.sendMessage` (`services/chat.service.ts:1300-1538`): sampling fields, `reasoning_control`, `chat_template_kwargs`, custom JSON, `x-conversation-id` | options from `getApiOptions` (`stores/chat/index.svelte.ts:544`) | `localStorage` stream-resume state (`:97-99,1530`), `document`/`window` visibility (`:702-728,1982-2000`), `performance` | llama-server `POST /v1/chat/completions` (SSE) |
| 11 | Parse stream, tool calls | `handleStreamResponse` `:598`, `mergeToolCallDeltas` `:1832`; harness assembles calls (`ui/lib/harness/src/harness.ts:47`) | deltas | DOM events for resume | none |
| 12 | Gate a call | `executeTool` (`stores/agentic/index.svelte.ts:1070-1404`): private-path block, loop guard, folder guard, memory budget, connector and signed-in permissions, board gate, approval plan, card | per-run guards in Maps | `toast`, `SvelteSet`, gates waiting on the person | `POST /api/folderguard/check` (`services/folder-guard.ts:125`), connector permissions |
| 13 | Execute | `dispatchTool` `:671-827` | args | each executor imports its own stores | notebook `GET /api/notebook?...` (`services/notebook.service.ts:33`); search_chats `GET /api/search/messages` (`services/search-chats.service.ts:123`); file tools llama-server `POST /tools` with `x-tool-cwd` (`services/tools.service.ts:32,67`) |
| 14 | Append results, repeat | harness events to callbacks `:908-1063`; messages saved by the chat store callbacks (`stores/chat/index.svelte.ts:1266-1492`) | DB messages, current node | `conversationsStore` runes | messages put/update |
| 15 | After the reply | `onFlowComplete` `:1405-1436`: notebook sync, pin as we go, pre-encode; title by the model `:1511-1514` | active messages | runs **only if the chat is the open one** (`:1422`; `services/pin-auto.service.ts:16-20`) | `POST /api/notebook/sync`, `POST /api/notebook/summarize` (`services/notebook.service.ts:12-18`); `POST /api/pins/observe` (`services/pins.service.ts:218-219`) |

### 1b. Import probe (Node 24 + tsx, scratch copy outside the repo, deleted afterwards)

| Module | Result | Why |
|---|---|---|
| `ui/lib/harness` (index) | **loads** | no app imports |
| `utils/prompt-parts.ts`, `pins-block.ts`, `loop-guard.ts`, `token-scale.ts`, `tool-approval.ts`, `connector-permissions.ts`, `compaction-setting.ts`, `pin-auto.ts`, `midrun-record.ts` | **load** | no barrel imports |
| `utils/compaction.ts`, `context-fit.ts`, `midrun-compaction.ts`, `memory-budget.ts`, `search-chats.ts`, `notebook-tool.ts`, `request-shape.ts`, `incomplete-tool-calls.ts` | fail, then **load** once `.svelte` files are stubbed and the UI libraries installed | `#lib/enums/index.ts` -> `@ggml-org/llama-ui/models` -> `ModelCard.svelte`; `#lib/constants/index.ts` -> `@lucide/svelte`, `phosphor-svelte`, `@ggml-org/llama-voice`, `@ggml-org/llama-huggingface` |
| `services/notebook.service.ts`, `pins.service.ts`, `summary.ts`, `runlog.ts`, `store-error.ts`, `remote-db.ts` | **fail**: `$state is not defined` | `store-error.ts:13` imports `toast` from `svelte-sonner`, whose runes need the Svelte compiler; `remote-db.ts:17` also reads `import.meta.env.VITE_STORE_URL` [read: would throw next] |
| `utils/index.ts`, `services/learning-memory.ts`, `search-chats.service.ts`, `chat.service.ts`, both stores | **fail**: `Cannot find package '$app'` | SvelteKit-only imports via `services/settings.service.ts` and `stores/device.svelte.ts`; then runes in `.svelte.ts` |

So: services and stores cannot be imported from Node without a rewrite of their edges; the logic inside many utils already can.

## 2. The core boundary

Package `ui/lib/agent-core` (`@margin/agent-core`), built with `tsc` like the harness (explicit `.js` import suffixes, `ui/lib/harness/package.json` scripts), Node 20+. Rules, checked by a test: no `svelte*`, no `$app`, no `#lib/*`, no `import.meta.env`, no `window`/`document`/`localStorage`, no module-level mutable state (the token scale and the stub memory become session fields).

```ts
// ports: everything the core needs from outside
export interface StorePort {
  memory(conv: string): Promise<MemoryNotes>;            // GET /api/memory?conv=  (me/, folder, aliases)
  defaults(): Promise<{ principles: string }>;           // GET /api/defaults
  pins(conv: string): Promise<BlockPin[]>;               // GET /api/pins?conv=
  heldPins: { get(conv: string): HeldPins | null; set(conv: string, h: HeldPins): Promise<void> }; // the prefs key the UI uses
  branch(conv: string): Promise<StoredMessage[]>;        // current path
  save(messages: StoredMessage[]): Promise<void>;        // /api/messages/put
  summarize(messages: ChatMessage[], prompt: string): Promise<string>; // POST /api/summarize
  saveEpisode(e: EpisodeInput): Promise<{ ledger?: string; manifest?: string }>; // POST /api/episodes
  notebookSync(conv: string, m: NotebookMessage[]): Promise<void>;
  observePins(conv: string, turn: TurnMessage[]): Promise<AutoOutcome>;
  folderGuard(conv: string, call: ToolCall, folder?: string): Promise<GuardOutcome>;
}
export interface ToolExecutor { definition: ToolDefinition; run(call: ToolCall, ctx: ToolContext): Promise<ToolResult> }
export interface ApprovalGate { decide(call: ToolCall, plan: ApprovalPlan): Promise<'once' | 'deny'> }  // UI: the cards; CLI: refuse
export interface Clock { now(): number }
export interface EventSink { emit(e: CoreEvent): void }   // text, reasoning, tool_call, tool_result, message, compaction_*, pins, timings
export interface CoreSettings { contextSize: number | null; autoCompactAt: number | null; preserveSteps: number; preserveTokens: number;
  toolApproval: ApprovalLevel; learningMemory: boolean; notebookTools: boolean; maxTurns: number; systemMessage: string; sampling: SamplingOptions }
// the model is the harness's own InferenceClient (ui/lib/harness/src/types.ts:156)

export function buildRequest(s: SessionState, settings: CoreSettings, notes: HeldNotes, caps: ModelCaps, tools: ToolDefinition[]): ChatCompletionRequest;
export function shouldCompact(branch: StoredMessage[], notesChars: number, extraChars: number, settings: CoreSettings, scale: TokenScale): boolean;
export function createSession(ports: Ports, settings: CoreSettings): { send(conv: string, text: string, signal?: AbortSignal): Promise<TurnOutcome> };
```

**Moves into the core:** request assembly (stage 8 and the body of stage 10, minus transport), compaction decision and plan (stages 2, 3 and 9, minus streaming UI), the tool gate pipeline order (stage 12, with permission prompts behind `ApprovalGate`), the turn session that drives the harness (stages 6, 11, 14), the after-reply hooks as events (stage 15).
**Stays in the Svelte stores as the adapter:** runes and session state for the UI, toasts, cards (`AgenticGates`), stream resume and visibility handling, router model loading, title generation, pre-encode, MCP, browser, computer, board, Google, schedule executors.
**Identical UI behaviour** is proved by the S0 goldens staying byte-identical across every step, plus the existing unit and e2e specs named per step.

## 3. Extraction sequence (smallest safe steps first)

Each step is one PR, independently shippable. Gates for every step: `scripts/typecheck.sh`, `npx svelte-kit sync && npx svelte-check` (0 errors), `npx vitest run --project=unit`, and the S0 golden spec. No layout changes anywhere, so no four-width runs (one width, 1440, for the golden spec; AGENTS.md asks 1440 and 390 only for things a person clicks).

| Step | What | Test definition of done | Risk | Extra e2e to re-run |
|---|---|---|---|---|
| **S0** characterization | (a) unit golden: `normalizeMessagesForApi` + `requestFor` + the `sendMessage` body for 6 scripted chats (new chat with default principles, own system message, pins block + delta, after a compaction with ledger/manifest, tool round with notebook/search_chats/read_file results, over-window trim), stores mocked as `tests/unit/agentic-flow.test.ts:7-17` does. (b) e2e recorder `desktop/test/request-golden.mjs` on `helpers/stack-scripted.mjs` with `page.route('**/v1/chat/completions')` recording bodies, as `desktop/test/annotate-image.mjs:85-91` does, and scripted tool calls as `desktop/test/approval.mjs:29,76-77` does; seeds a long chat through the store API as `desktop/test/autocompact.mjs:21-32` does, so a real auto-compaction runs (summary writer scripted). Writes `desktop/test/golden/requests/*.json` with `--record`, compares otherwise. | Both goldens committed; a planted one-character change in `withLearningNotes` turns both RED, restored turns GREEN (mutation check by file backup) | LOW (tests only) | none |
| S1 | Pure utils import enums and constants from leaf files (`#lib/enums/tools.enums.ts`, `#lib/constants/compaction.constants.ts`, ...), not the barrels. A guard test lists the modules that must stay Node-importable. | Node import test GREEN for the 17 modules in 1b; goldens unchanged | LOW | none |
| S2 | Create `ui/lib/agent-core`; MOVE the pure modules (compaction math, context-fit, midrun-compaction, prompt-parts, pins-block, loop-guard, memory-budget, request-shape, incomplete-tool-calls, notebook-tool and search-chats formatters, tool-approval, token-scale as a class); the old paths re-export, so no UI import changes. Wire into `tsconfig.json` paths and `vite.config.ts` aliases as the harness is (`tsconfig.json:55-56`, `vite.config.ts:140-142`). | Existing unit tests for these modules pass unchanged (`compaction.test.ts`, `context-fit.test.ts`, `midrun-*.test.ts`, `pins-block.test.ts`, `prompt-parts.test.ts`, `request-shape.test.ts`, `notebook-tool.test.ts`, `search-chats.test.ts`); agent-core's own `vitest` and `tsc` clean; goldens unchanged | MEDIUM (many files, mechanical) | none |
| S3 | Extract `buildRequest` from `chat.service.ts:148-199,1027-1076,1404-1518`; `ChatService` calls it with held notes and caps it gathers itself | goldens byte-identical; `ask-request.test.ts`, `request-helpers.test.ts`, `learning-memory-per-chat.test.ts`, `pins-compaction.test.ts` GREEN | **HIGH** (every request) | `default-principles.mjs`, `pins-prompt.mjs`, `context-pins.mjs`, `context-panel.mjs` |
| S4 | **CLI v0** (section 4) on harness + `buildRequest` + core compaction math, its own small orchestration | CLI e2e (section 4) GREEN on a throwaway stack | MEDIUM (new code, no UI change) | none |
| S5 | **Parity test** (section 5) | GREEN; planted drift in UI-only code turns it RED | LOW | `request-golden.mjs` |
| S6 | Extract compaction decision + plan (`shouldCompact`, cut, summary input, notes append or re-summary) with `StorePort.summarize/saveEpisode`; chat store keeps the streaming node | goldens unchanged; `compaction*.test.ts`, `chat-compaction-reads.test.ts`, `repeat-compaction.test.ts`, `midrun-*.test.ts` GREEN | **HIGH** | `autocompact.mjs`, `pins-prompt.mjs` (its `/compact` step), `notebook-model.mjs` |
| S7 | Extract the tool gate pipeline (order of `executeTool:1080-1147` and the plan at `:1228-1248`) with `ApprovalGate`; connector, signed-in and board specifics stay as UI-side gate plugins | goldens unchanged (tool rounds); `agentic-flow.test.ts` GREEN | **HIGH** (security path: private files, folder guard) | `approval.mjs`, `confine.mjs`, `connectors-permissions.mjs` |
| S8 | `createSession` drives the harness; the agentic store maps `CoreEvent`s to its callbacks and runes; CLI switches from its own orchestration to `createSession` | goldens and parity unchanged; full unit run GREEN | **HIGH** | all specs above |

Steps S6 to S8 each need the owner's go after reading the previous PR's numbers.

## 4. The CLI

- **Name and place:** `margin-chat` in `ui/apps/margin-chat/` (TypeScript, Node 24, `tsc` build, no Vite). Not `llama-chat` (taken, section 0) and not `margin-agent` (the Python folder agent, `agent_memory.py:3`).
- **Commands:**
  - `margin-chat seed --store URL --file chats.jsonl` writes conversations and messages through `/api/conversations/put` and `/api/messages/put` with the timestamps given (as `autocompact.mjs:31-32`), parent/child links and `currNode`. No model, no hooks: what a store holds after an import.
  - `margin-chat ingest --store URL --model URL --conv ID --file turns.jsonl [--window N]` replays a chat turn by turn the way the app would treat each turn: core `shouldCompact` before each user turn (summary via `/api/summarize`), user + assistant from the file (no chat model), then the after-reply hooks (notebook sync, `POST /api/pins/observe`). **This path does not exist in the UI** (the UI's assistant text always comes from the model); it reuses the same core functions and says so in its output.
  - `margin-chat ask --store URL --model URL --conv ID --question TEXT [--date D]` sends one user turn through the real loop with the v1 tools and prints the answer.
- **v1 tools:** `notebook_index/search/read/resume` (`utils/notebook-tool.ts:9`, store HTTP), `search_chats` (store FTS), the file tools `read_file`, `grep_search`, `file_glob_search` on llama-server `POST /tools` with `x-tool-cwd` exactly as `services/tools.service.ts:32-71` (memory notes are episode files read this way, budgeted by `memory-budget.ts`), pins (the held block in the system message, the delta on the user message, auto pins after the reply; there is no pin TOOL in the model's list [read: `utils/browser-tool-definitions.ts` has no pin tool]). The private-path block and the store folder guard run before every file call, as in the UI.
- **Refusal:** any other tool name, or any call that the UI would ask the person about, returns to the model, and logs: `Not available in margin-chat: <tool> needs <approvals | the browser | the board | a connector | computer control>, which this headless run does not have. Answer from what you can read, or say you cannot.` Starting with a flag that asks for those (for example `--tools all`) exits 2 with the same words.
- **Real stack:** the CLI does not start servers. A wrapper `margin-chat stack` (or the benchmark) starts the store on a free port with a temp `MARGIN_DATA_DIR` and temp `HOME`, as `desktop/test/helpers/stack.mjs:92-111` does, and refuses ports 8123/8124 and the live folders with the same rule as `desktop/test/helpers/guard.mjs:8,20-30,49`. The model server is started by the caller and passed as `--model`.
- **Output:** JSON lines on stdout, one object per event: `run_start` (versions, section 8), `request` (sha256 of the normalised body, estimated tokens, message count), `tool_call` (name, arguments), `tool_result` (name, chars, isError, refused), `compaction` (kind auto or midrun, tokens before and after, summary chars, episode number), `pins` (added, moved), `answer` (text, `prompt_n`, `predicted_n`, ms), `run_end` (turns, tool calls, exit reason). `--dump-requests DIR` writes every request body for the parity test and for offline grading.
- **CLI e2e (S4 done):** on a throwaway stack with a scripted model server (records requests, answers with a scripted `notebook_search` call then a final answer): `seed` then `ask` gives the scripted answer; the recorded tool call ran against the store and its result is in the second request; a non-v1 tool call gets the refusal text; nothing touched 8123/8124 (guard test).

## 5. The parity test

- **Same chat, both clients:** the same store fixture (seeded through the store API), the same settings in prefs, the same scripted model answers. The UI side is `request-golden.mjs` (S0b); the CLI side runs `margin-chat ask --dump-requests`. Both write normalised request JSON per model call.
- **Tool list:** the UI chat is set to the v1 subset through the chat's tool policy (`disabledTools`, `stores/agentic/index.svelte.ts:1740-1743`), so the lists can match; order is already deterministic (`stores/tools.svelte.ts:371-375`).
- **Normalised before comparing (and only these):** the pins fence token (random, `utils/pins-block.ts:84-90,138-152`) replaced by `TOKEN`; tool call ids; temp folder paths and ports replaced by placeholders; `x-conversation-id` header (not in the body). Timings fields are not in requests.
- **Must match byte for byte after that:** `messages` (system prompt and notes, every user, assistant, tool message, compaction summary text with episodes hint, ledger and manifest sections), `tools`, and the body fields (`reasoning_format`, `reasoning_control`, `chat_template_kwargs`, sampling fields, `stream`, `return_progress`).
- **Fails loudly:** the comparison prints the first differing JSON path and both values, and the goldens carry a header naming the source files and their sha256; a UI change that alters any request fails `request-golden.mjs` until the golden is re-recorded in the same PR, and the parity test fails until the CLI matches. Mutation check (S5 done): plant a change in UI-only code (`connectorNotesFor`), expect RED.
- **Not covered, said in every report:** the pre-encode request (`n_predict: 0`, filtered as `annotate-image.mjs:90` does), title generation, MCP, browser, board.

## 6. Facts asked for

- **(a) Seeded chats and automatic pins / `me/`:** seeding through `/api/<table>/put` triggers only the SQLite FTS triggers (`store/src/chatstore/fts.py:57-63`), so `search_chats` sees seeded chats. It does **not** pin: auto pins come from the page after each reply, `pinAsWeGo` -> `POST /api/pins/observe` (`stores/chat/index.svelte.ts:1428`, `services/pin-auto.service.ts:16-31`, `store/src/chatstore/pins_routes.py:58-62`), and only for the open chat. The notebook is synced by the page after each reply (`stores/chat/index.svelte.ts:1420-1425`), but a notebook READ rebuilds a short log from `chats.db` (`store/src/chatstore/notebook_routes.py:49`, `notebook_restore.py:1-8`), so notebook tools work on seeded chats. `me/notes.md` is written only by the scheduled "Learn from my chats" job, once a day when idle, after the person approves it (`store/src/chatstore/me_job.py:1-5,21-24`), over chats used in the last `CONSOLIDATE_ACTIVE_DAYS` days (`me_consolidate.py:316`); seeded chats with old dates fall outside that cutoff [read].
- **(b) Compaction:** decided and executed client-side: the decision at `stores/chat/index.svelte.ts:943` (`> contextSize * autoAt`, `:1996`), the work in `summarizeIntoNode` (`:2065-2330`), mid-run in `MidRunCompactor` (`stores/agentic/index.svelte.ts:267-294,1615`). Endpoints: `POST /api/summarize`, messages put/update, `POST /api/episodes`, `GET /api/memory`, `GET /api/pins`, and `POST /api/episodes/consolidate` only with the Claude-merge setting.
- **(c) Electron headless on macOS:** not truly headless. `launch.mjs` sets `MARGIN_TEST_OFFSCREEN` so windows are hidden, off every display and non-activating (`desktop/test/helpers/launch.mjs:1-4,24,63`; `desktop/test-mode.js:2-7`), which still needs a logged-in macOS GUI session [not verified: not run, the machine is busy]. A truly headless option exists: `launchChromium()` (headless Chromium shell, `launch.mjs:96-102`) against the page served by the throwaway stack; S0b should try it first and fall back to off-screen Electron.
- **(d) Owner data and ports:** the shared helpers refuse ports 8123/8124 and the live folders (`guard.mjs:8,20-30,49`), use free ports, a temp data folder, a temp store `HOME`, a temp profile and the mock keychain (`stack.mjs:92-111`, `launch.mjs:27-31,65-68`). They do read and write the shared uv cache (`stack.mjs:111`) and Playwright's browser cache (`launch.mjs:88-93`), and start `llama-server` from `PATH` on its own port. Two specs break the pattern: `default-principles.mjs` uses fixed ports 8241/8242 and a special build (its header, lines 1-4); `autocompact.mjs` says "Run.sh must be up" and "the REAL model" (lines 1-3) but imports `stack.mjs`, whose router has no model (`stack.mjs:1-3`), so its "the model answered" check cannot pass as written [read, not run]. Both get an issue; the golden spec uses the shared helpers only.

## 7. Effort, order, parallel work, owner go

Estimates in builder days, not measured.

| Step | Size | Days [estimate] | Can run in parallel with | Owner go |
|---|---|---|---|---|
| S0 goldens | M | 2-3 | S1 | no |
| S1 barrels | S | 0.5-1 | S0 | no |
| S2 move pure modules | M | 1-2 | after S0+S1 | no |
| S3 request builder | M | 2 | after S2 | yes (HIGH) |
| S4 CLI v0 | M | 2-3 | after S3 | no |
| S5 parity test | S | 1 | after S4 | no |
| S6 compaction | L | 3-4 | after S5 | yes |
| S7 tool gate | L | 3-4 | after S6 (both touch the agentic store) | yes |
| S8 session | L | 3-5 | after S7 | yes |

About 9-13 days to a parity-tested CLI (S0 to S5), 18-26 days in all [estimate]. At most two builders at once, so S0 and S1 are the only pair that runs together.

## 8. How the benchmark calls it

The benchmark repo adds a "Margin adapter" that: starts a throwaway store (temp data dir, free port) and the summary and chat model servers it already runs under `heavy.sh`; per LongMemEval question runs `margin-chat ingest` with the haystack turns (dates as message timestamps and, per that plan's question 2, the `[Session date: ...]` line in the text) then `margin-chat ask --date <question_date>`; reads the JSON lines; grades offline with its own judge. The `ingest` command replaces the harness's compaction placement (fixes D1, D2, D3, D4 there by using the app's code) and the real pins (A4).

Recorded with every result (from `run_start`): Margin git commit and `git describe` (today `v0.2.0-211-g185ea056`), `@margin/agent-core` version, sha256 of the normalised system prompt and of the tool list, the store build id from `/health` (`AGENTS.md:76`), the model file name and size, the llama-server build from `/props` [not verified: field name], the CLI flags.

## 9. Risks and the fallback

| Risk | What we do |
|---|---|
| S3/S6/S7 change what the model is sent | goldens byte-identical or the PR does not merge; one HIGH step per PR; owner go each |
| The UI request depends on state the CLI cannot see (held pins block in prefs, frozen tool list, token scale learned from overflows) | the CLI reads the same prefs key for the held block; parity fixture starts from a fresh chat; token scale starts at 1 in both and is reported |
| The goldens are brittle (random token, ids, paths) | normalise only the list in section 5; every other difference is a real one |
| Electron cannot run while the machine is busy or locked | S0b tries headless Chromium first; the unit golden (S0a) still gates every step |
| `ingest` is a path the UI never takes | labelled in its output and in the benchmark report; parity covers `ask`, not `ingest` |
| Upstream harness changes | the core wraps it; harness tests (`ui/lib/harness/tests/harness.test.ts`) stay its contract |

**Fallback if S6 to S8 prove too risky:** stop after S5. The CLI keeps its own small orchestration over the harness, the core's pure modules and `buildRequest`, and the parity test keeps it honest against the UI; drift shows up as a RED test, not as silent wrong benchmark numbers.

## 10. Open questions for the owner

1. **Ship the CLI after S5, before the UI refactors (S6 to S8)?** Recommended: yes; the benchmark gets real behaviour sooner and the parity test guards it.
2. **Tool list for v1: offer only the subset, or offer the UI's full list and refuse at the call?** Recommended: offer only the subset (the model does not waste turns on tools it cannot use) and refuse any other name at the call; parity runs the UI with the same subset through the chat's tool policy.
3. **`ingest` replays turns through the app's compaction and hooks without a chat model, a path the UI never takes. Accept it as the feed for the benchmark?** Recommended: yes, labelled; the alternative (asking the chat model ~500 turns per haystack) costs hours per question.
4. **The Python agents (`agent_run.py`, `agent_cli.py`): leave them for now?** Recommended: yes; open one issue each to share the core's prompt texts later (the store stays stdlib Python).
5. **Package name `@margin/agent-core` in `ui/lib/agent-core` and CLI name `margin-chat`?** Recommended: yes.
