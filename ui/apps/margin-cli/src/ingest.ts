// `margin-cli ingest`: replay a chat turn by turn the way the app would treat each turn, with NO chat model. The app's assistant text always comes
// from the model, so this path does not exist in the app: the run says so (`"feed":"ingest"` in run_start) and the benchmark report must too.
//   before each user turn: the auto-compaction check (shouldCompact with --window and --threshold), the summary through /api/summarize, the node and
//   the episode through the same endpoints the chat store uses; then the user and assistant messages from the file; then the after-reply hooks.
// Of the request builder it needs only `normalize`, for the summary request (the app's summary request is its normalized messages).
import { MessageRole, MessageType } from "@margin/agent-core";
import { readFileSync } from "node:fs";
import { ChatWriter } from "./chat-writer.js";
import { compactBranch, shouldCompact, type CompactionSettings } from "./compaction.js";
import type { EventSink } from "./events.js";
import { HeldPins } from "./pins.js";
import { afterReply, type HookTasks } from "./hooks.js";
import { asNumber, asString, isRecord, tryParseJson, type JsonObject } from "./json.js";
import { readNotes } from "./notes.js";
import { chatTitle } from "./title.js";
import type { ChatContext, RequestBuilder } from "./request-builder.js";
import type { StoreClient } from "./store-client.js";
import { ensureProject } from "./workspace.js";

export interface IngestTurn {
  user: { content: string; timestamp: number };
  assistant: { content: string; timestamp: number };
}

/** One message per line: {"role":"user"|"assistant","content","timestamp"?}. A user line must be followed by an assistant line. */
export function parseTurns(text: string, start: number): IngestTurn[] {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const turns: IngestTurn[] = [];
  let at = 0;
  let clock = start;
  const next = (row: JsonObject): number => {
    const stamped = asNumber(row.timestamp);

    clock = stamped ?? clock + 1000;

    return clock;
  };
  const read = (index: number): { role: string; content: string; row: JsonObject } => {
    const row = tryParseJson(lines[index] ?? "");

    if (row === null || !isRecord(row)) throw new Error(`line ${index + 1}: not a JSON object`);

    const content = asString(row.content);

    if (content === undefined) throw new Error(`line ${index + 1}: "content" must be text`);

    return { content, role: asString(row.role) ?? "", row };
  };

  while (at < lines.length) {
    const user = read(at);
    const assistant = at + 1 < lines.length ? read(at + 1) : null;

    if (user.role !== "user") throw new Error(`line ${at + 1}: expected a user message, got "${user.role}"`);

    if (!assistant || assistant.role !== "assistant") throw new Error(`line ${at + 2}: a user message must be followed by an assistant message`);

    const userAt = next(user.row);

    turns.push({ assistant: { content: assistant.content, timestamp: next(assistant.row) }, user: { content: user.content, timestamp: userAt } });
    at += 2;
  }

  return turns;
}

export function readTurns(path: string, start: number): IngestTurn[] {
  return parseTurns(readFileSync(path, "utf8"), start);
}

export interface IngestDeps {
  store: StoreClient;
  builder: RequestBuilder;
  conversationId: string;
  /** the home folder, for the working-directory note */
  home: string | null;
  /** the chat's name; none: made from the first message, as the app does */
  chatName?: string;
  /** `--workspace`: the project a new chat is made in */
  workspace?: string;
  turns: IngestTurn[];
  compaction: CompactionSettings;
  context: Omit<ChatContext, "notes" | "pinned" | "pinsBuiltAt">;
  sink: EventSink;
}

export interface IngestResult {
  turns: number;
  compactions: number;
  /** compactions that failed (the replay went on without them) */
  compactionFailed: number;
}

export async function runIngest(deps: IngestDeps): Promise<IngestResult> {
  const { store, conversationId, sink } = deps;
  const writer = new ChatWriter(store, conversationId);
  const tasks: HookTasks = { pending: [] };
  let compactions = 0;
  const failures = { count: 0 };

  const existing = await writer.conversation();
  const first = deps.turns[0]?.user;
  const chatName = deps.chatName ?? existing?.name ?? chatTitle(first?.content ?? "", deps.context.settings);

  // a new chat is made as the app makes one (see ask.ts)
  if (!existing) {
    const system = deps.context.settings.systemMessage;

    await writer.start({ home: deps.home, name: chatName, systemPrompt: typeof system === "string" ? system : undefined, timestamp: first?.timestamp ?? Date.now(), workspaceId: deps.workspace ? await ensureProject(store, deps.workspace) : undefined });
  }

  const held = new HeldPins(store);

  await held.ensure(conversationId);

  for (const turn of deps.turns) {
    let branch = await writer.branch();
    let notes = await readNotes(store, conversationId, deps.compaction.window);
    const contextNow = (): ChatContext => ({ ...deps.context, notes, pinned: held.block(conversationId), pinsBuiltAt: held.builtAt(conversationId) });
    const verdict = shouldCompact(branch, notes.text.length + notes.folderText.length, turn.user.content.length, deps.compaction);

    if (verdict.fire) {
      const before = branch.length;

      branch = await compactBranch({ ...deps, chatName, context: contextNow(), failures, held, settings: deps.compaction, writer }, branch);

      if (branch.length !== before) compactions++;

      // the notes are read again after a compaction (refreshChatMemory)
      notes = await readNotes(store, conversationId, deps.compaction.window);
    }

    // the user's message carries what changed in the pins since the model was last told
    const note = await held.takeDelta(conversationId, branch);

    await writer.append({ content: turn.user.content, role: MessageRole.USER, timestamp: turn.user.timestamp, type: MessageType.TEXT, ...note });
    await writer.append({ content: turn.assistant.content, role: MessageRole.ASSISTANT, timestamp: turn.assistant.timestamp, type: MessageType.TEXT });
    await afterReply(store, conversationId, await writer.branch(), sink, tasks);
  }

  await Promise.all(tasks.pending);

  return { compactionFailed: failures.count, compactions, turns: deps.turns.length };
}
