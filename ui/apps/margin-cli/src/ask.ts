// `margin-cli ask`: one user turn through the harness loop with the v1 tools, the way the app runs a send:
// the auto-compaction check, the user message, the loop (model call, tool calls, repeat), the saved messages, the after-reply hooks.
import { createHarness, type HarnessEvent, type Tool, type ToolCall } from "@ggml-org/llama-harness";
import { MessageRole, MessageType, sliceAtLastCompaction } from "@margin/agent-core";
import { ChatWriter } from "./chat-writer.js";
import { compactBranch, shouldCompact, type CompactionSettings } from "./compaction.js";
import type { AnswerEvent, EventSink } from "./events.js";
import { afterReply, type HookTasks } from "./hooks.js";
import { createCliInference } from "./inference.js";
import { HeldPins } from "./pins.js";
import type { JsonObject } from "./json.js";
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

interface Saved {
  assistant: { content: string; toolCalls: ToolCall[] };
  results: { call: ToolCall; content: string }[];
}

export async function runAsk(deps: AskDeps): Promise<AskResult> {
  const { store, sink } = deps;
  const now = deps.now ?? Date.now;
  const writer = new ChatWriter(store, deps.conversationId);
  const tasks: HookTasks = { pending: [] };
  const chat = await writer.conversation();
  const chatName = chat?.name ?? deps.conversationId;

  if (!chat) await writer.create(chatName, now());

  const window = deps.compaction?.window ?? null;
  const held = new HeldPins(store, now);

  await held.ensure(deps.conversationId);

  let notes = await store.memory(deps.conversationId, window);
  const context: ChatContext = { conversationId: deps.conversationId, notes, pinned: held.block(deps.conversationId), pinsBuiltAt: held.builtAt(deps.conversationId), settings: deps.settings, windowTokens: window };
  let branch = await writer.branch();

  // nearly full: compact first, so this message starts from a summary instead of failing with "exceeds the available context size"
  if (deps.compaction && shouldCompact(branch, notes.text.length + notes.folderText.length, deps.question.length, deps.compaction).fire) {
    branch = await compactBranch({ builder: deps.builder, chatName, context, held, settings: deps.compaction, signal: deps.signal, sink, store, writer }, branch);
    notes = await store.memory(deps.conversationId, window);
    Object.assign(context, { notes, pinned: held.block(deps.conversationId), pinsBuiltAt: held.builtAt(deps.conversationId) });
  }

  // the user's message carries what changed in the pins since the model was last told (stage 5 of a send)
  const note = await held.takeDelta(deps.conversationId, branch);

  branch = [...branch, await writer.append({ content: deps.question, role: MessageRole.USER, timestamp: now(), type: MessageType.TEXT, ...note })];

  const definitions = await v1Definitions(deps.modelUrl, deps.fetchImpl);
  const tools: Tool[] = createRunTools(definitions, { clock: deps.clock, conversationId: deps.conversationId, fetchImpl: deps.fetchImpl, folder: deps.folder, home: deps.home, modelUrl: deps.modelUrl, notes, store });
  const recorder = createRecorder(sink, deps.dumpDir);
  const inference = createCliInference({ builder: deps.builder, context, fetchImpl: deps.fetchImpl, modelUrl: deps.modelUrl, model: deps.modelName, recorder });
  const messages = deps.builder.normalize({ ...context, branch: sliceAtLastCompaction(branch) });
  const saved: Saved[] = [];
  let answer = "";
  let exit = "error";
  let toolCalls = 0;
  let turns = 0;
  let promptN = 0;
  let predictedN = 0;
  const started = now();

  for await (const event of createHarness(inference).run(messages, tools, deps.signal, { maxTurns: deps.maxTurns })) {
    const note = describe(event, saved);

    if (event.type === "turn_start") turns = event.turn;

    if (event.type === "tool_call") toolCalls++;

    if (event.type === "message" && event.final) {
      answer = event.content;
      promptN = event.timings?.prompt_n ?? 0;
      predictedN = event.timings?.predicted_n ?? 0;
    }

    if (event.type === "done") exit = event.reason;

    if (event.type === "error") exit = `error: ${event.error.message}`;

    if (note) sink.emit(note);
  }

  await persist(writer, saved, answer, now);

  const final: AnswerEvent = { event: "answer", ms: now() - started, predictedN, promptN, text: answer };

  sink.emit(final);
  await afterReply(store, deps.conversationId, await writer.branch(), sink, tasks);
  await Promise.all(tasks.pending);

  return { answer, exit, toolCalls, turns };
}

/** The CLI event for one harness event, and the bookkeeping for the messages the app would save. */
function describe(event: HarnessEvent, saved: Saved[]) {
  if (event.type === "message" && !event.final && event.toolCalls) {
    saved.push({ assistant: { content: event.content, toolCalls: event.toolCalls }, results: [] });

    return null;
  }

  if (event.type === "tool_call") {
    return { arguments: event.toolCall.function.arguments, event: "tool_call" as const, id: event.toolCall.id, name: event.toolCall.function.name };
  }

  if (event.type === "tool_result") {
    const name = event.toolCall.function.name;
    const unknown = unknownToolName(event.result.content);
    const content = unknown === null ? event.result.content : refusalText(name, needFor(name));

    saved[saved.length - 1]?.results.push({ call: event.toolCall, content });

    return { chars: content.length, event: "tool_result" as const, id: event.toolCall.id, isError: event.result.isError === true || unknown !== null, name, refused: unknown !== null };
  }

  return null;
}

/** The messages the app saves for a run: each assistant step with its calls, each tool result, and the final answer. */
async function persist(writer: ChatWriter, saved: Saved[], answer: string, now: () => number): Promise<void> {
  for (const step of saved) {
    await writer.append({ content: step.assistant.content, role: MessageRole.ASSISTANT, timestamp: now(), toolCalls: JSON.stringify(step.assistant.toolCalls), type: MessageType.TEXT });

    for (const result of step.results) await writer.append({ content: result.content, role: MessageRole.TOOL, timestamp: now(), toolCallId: result.call.id, type: MessageType.TEXT });
  }

  await writer.append({ content: answer, role: MessageRole.ASSISTANT, timestamp: now(), type: MessageType.TEXT });
}
