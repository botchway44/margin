// `margin-cli ask`: one user turn through the harness loop with the v1 tools, the way the app runs a send:
// the auto-compaction check, the user message, the loop (model call, tool calls, repeat), the saved messages, the after-reply hooks.
import { createHarness, type HarnessEvent, type Tool } from "@ggml-org/llama-harness";
import { MessageRole, MessageType, sliceAtLastCompaction } from "@margin/agent-core";
import { ChatWriter } from "./chat-writer.js";
import { compactBranch, shouldCompact, type CompactionSettings } from "./compaction.js";
import type { AnswerEvent, EventSink } from "./events.js";
import { afterReply, type HookTasks } from "./hooks.js";
import { createCliInference } from "./inference.js";
import { HeldPins } from "./pins.js";
import { chatTitle } from "./title.js";
import type { JsonObject } from "./json.js";
import { readNotes } from "./notes.js";
import { createRecorder } from "./recorder.js";
import type { ChatContext, RequestBuilder } from "./request-builder.js";
import type { StoreClient } from "./store-client.js";
import { createRunTools, v1Definitions } from "./tools/index.js";
import { needFor, refusalText, unknownToolName } from "./tools/refusal.js";

export interface AskDeps {
  store: StoreClient;
  modelUrl: string;
  modelName?: string;
  builder: RequestBuilder;
  conversationId: string;
  question: string;
  /** the date `get_datetime` answers with (`--date`; the clock when none) */
  clock: () => Date;
  /** the owner's live folders (guard.ts liveFolders) */
  live: readonly string[];
  folder: string | null;
  home: string | null;
  /** compaction settings when `--window` is given; null: the check is skipped */
  compaction: CompactionSettings | null;
  maxTurns: number;
  settings: JsonObject;
  dumpDir?: string;
  sink: EventSink;
  signal?: AbortSignal;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

export interface AskResult {
  answer: string;
  exit: string;
  turns: number;
  toolCalls: number;
}

export async function runAsk(deps: AskDeps): Promise<AskResult> {
  const { store, sink } = deps;
  const now = deps.now ?? Date.now;
  const writer = new ChatWriter(store, deps.conversationId);
  const tasks: HookTasks = { pending: [] };
  const existing = await writer.conversation();
  const chatName = existing?.name ?? chatTitle(deps.question, deps.settings);

  // a new chat is made as the app makes one: a folder of its own, the root, the working-directory note, a name from its first message
  if (!existing) {
    const system = deps.settings.systemMessage;

    await writer.start({ cwd: deps.folder ?? undefined, home: deps.home, name: chatName, systemPrompt: typeof system === "string" ? system : undefined, timestamp: now() });
  }

  const folder = deps.folder ?? (await store.workingFolder(deps.conversationId));

  const window = deps.compaction?.window ?? null;
  const held = new HeldPins(store, now);

  await held.ensure(deps.conversationId);

  let notes = await readNotes(store, deps.conversationId, window);
  const context: ChatContext = { conversationId: deps.conversationId, notes, pinned: held.block(deps.conversationId), pinsBuiltAt: held.builtAt(deps.conversationId), settings: deps.settings, windowTokens: window };
  let branch = await writer.branch();

  // nearly full: compact first, so this message starts from a summary instead of failing with "exceeds the available context size"
  if (deps.compaction && shouldCompact(branch, notes.text.length + notes.folderText.length, deps.question.length, deps.compaction).fire) {
    branch = await compactBranch({ builder: deps.builder, chatName, context, held, settings: deps.compaction, signal: deps.signal, sink, store, writer }, branch);
    notes = await readNotes(store, deps.conversationId, window);
    Object.assign(context, { notes, pinned: held.block(deps.conversationId), pinsBuiltAt: held.builtAt(deps.conversationId) });
  }

  // the user's message carries what changed in the pins since the model was last told (stage 5 of a send)
  const note = await held.takeDelta(deps.conversationId, branch);

  branch = [...branch, await writer.append({ content: deps.question, role: MessageRole.USER, timestamp: now(), type: MessageType.TEXT, ...note })];

  const definitions = await v1Definitions(deps.modelUrl, deps.fetchImpl);
  const tools: Tool[] = createRunTools(definitions, { clock: deps.clock, live: deps.live, conversationId: deps.conversationId, fetchImpl: deps.fetchImpl, folder, home: deps.home, modelUrl: deps.modelUrl, notes, store });
  const recorder = createRecorder(sink, deps.dumpDir);
  const inference = createCliInference({ builder: deps.builder, context, fetchImpl: deps.fetchImpl, modelUrl: deps.modelUrl, model: deps.modelName, recorder });
  const messages = deps.builder.normalize({ ...context, branch: sliceAtLastCompaction(branch) });
  let answer = "";
  let exit = "error";
  let toolCalls = 0;
  let turns = 0;
  let promptN = 0;
  let predictedN = 0;
  const started = now();

  for await (const event of createHarness(inference).run(messages, tools, deps.signal, { maxTurns: deps.maxTurns })) {
    if (event.type === "turn_start") turns = event.turn;

    if (event.type === "tool_call") toolCalls++;

    // the app saves each message as the run goes, so the notebook and the search read the chat as it stands (a tool that reads the chat sees this very step)
    if (event.type === "message") {
      await writer.append({ content: event.content, role: MessageRole.ASSISTANT, timestamp: now(), type: MessageType.TEXT, ...(event.toolCalls ? { toolCalls: JSON.stringify(event.toolCalls) } : {}) });

      if (event.final) {
        answer = event.content;
        promptN = event.timings?.prompt_n ?? 0;
        predictedN = event.timings?.predicted_n ?? 0;
      }
    }

    if (event.type === "tool_result") await writer.append({ content: toolText(event), role: MessageRole.TOOL, timestamp: now(), toolCallId: event.toolCall.id, type: MessageType.TEXT });

    if (event.type === "done") exit = event.reason;

    if (event.type === "error") exit = `error: ${event.error.message}`;

    const note = describe(event);

    if (note) sink.emit(note);
  }

  const final: AnswerEvent = { event: "answer", ms: now() - started, predictedN, promptN, text: answer };

  sink.emit(final);
  await afterReply(store, deps.conversationId, await writer.branch(), sink, tasks);
  await Promise.all(tasks.pending);

  return { answer, exit, toolCalls, turns };
}

/** What the tool message holds: the tool's text, or the refusal when the harness found no such tool. */
function toolText(event: Extract<HarnessEvent, { type: "tool_result" }>): string {
  const name = event.toolCall.function.name;

  return unknownToolName(event.result.content) === null ? event.result.content : refusalText(name, needFor(name));
}

/** The CLI event for one harness event. */
function describe(event: HarnessEvent) {
  if (event.type === "tool_call") {
    return { arguments: event.toolCall.function.arguments, event: "tool_call" as const, id: event.toolCall.id, name: event.toolCall.function.name };
  }

  if (event.type === "tool_result") {
    const refused = unknownToolName(event.result.content) !== null;
    const content = toolText(event);

    return { chars: content.length, event: "tool_result" as const, id: event.toolCall.id, isError: event.result.isError === true || refused, name: event.toolCall.function.name, refused };
  }

  return null;
}
