// The ONE place margin-cli asks "what does the app send to the model?". The loop is written against this interface and holds no request logic of its
// own. The real implementation (real-builder.ts) calls the app's request builder in @margin/agent-core (ui/lib/agent-core/src/request/); tests can
// pass a double through `CliDeps.builder`.
//
// It mirrors the app's two stages: the app first turns the stored branch into request messages (ChatService.normalizeMessagesForApi: notes, the held
// pins block, pin notes, repairs), then, for every model call of a run, shapes the body (fit to the window, tool list, sampling).
import type { ChatCompletionBody } from "@margin/agent-core";
import type { CoreMessage } from "@margin/agent-core";
import type { Message, ToolDefinition } from "@ggml-org/llama-harness";
import type { JsonObject, JsonValue } from "./json.js";
import type { MemoryNotes } from "./store-client.js";

/** What every call is told about the chat besides its messages. */
export interface ChatContext {
  conversationId: string;
  /** `GET /api/memory?conv=`: me/, the project's notes, the chat's folder */
  notes: MemoryNotes;
  /** the chat's held pins block ('' when there are no pins) and when it was built (pins.ts) */
  pinned: string;
  pinsBuiltAt?: number;
  /** the model's window in tokens (null: unknown, nothing is trimmed) */
  windowTokens: number | null;
  /** the saved settings as the app's prefs keep them (sampling, reasoning, learningMemory ...) */
  settings: JsonObject;
}

export interface NormalizeInput extends ChatContext {
  /** the part of the chat's branch the model reads: from the last compaction on, the new user message last */
  branch: CoreMessage[];
}

export interface FinalizeInput extends ChatContext {
  /** the run's whole history so far: `normalize`'s messages, then every assistant and tool message the loop added */
  messages: Message[];
  tools: ToolDefinition[];
  model?: string;
  /** where the run compacts by itself (null: Off), when it is not what the saved settings say (--threshold) */
  autoFraction?: number | null;
}

/** The body of `POST /v1/chat/completions`. */
export type ChatRequestBody = ChatCompletionBody;

export interface RequestBuilder {
  /** Stored branch to request messages (system prompt and notes included). */
  normalize(input: NormalizeInput): Message[];
  /** The body of one model call. */
  finalize(input: FinalizeInput): ChatRequestBody;
}

/** The body as plain JSON (what is hashed, dumped and sent). */
export function bodyJson(body: ChatRequestBody): JsonValue {
  const value: JsonValue = JSON.parse(JSON.stringify(body));

  return value;
}
