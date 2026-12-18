// The ONE place margin-cli asks "what does the app send to the model?". The loop is written against this interface and holds no request logic of its
// own: the real implementation is the app's request builder, extracted into @margin/agent-core (plan slice S3, builder B3) and wired in phase 2.
// Phase 1 only has the interface; tests use a minimal double (tests/helpers/builder-double.ts).
//
// It mirrors the app's two stages: the app first turns the stored branch into request messages (ChatService.normalizeMessagesForApi: notes, the held
// pins block, the cut at the last compaction, repairs), then, for every model call of a run, shapes the body (fit to the window, tool list, sampling).
import type { BlockPin, CoreMessage } from "@margin/agent-core";
import type { Message, ToolDefinition } from "@ggml-org/llama-harness";
import type { JsonObject, JsonValue } from "./json.js";
import type { MemoryNotes } from "./store-client.js";

/** What every call is told about the chat besides its messages. */
export interface ChatContext {
  conversationId: string;
  /** `GET /api/memory?conv=`: me/, the project's notes, the chat's folder */
  notes: MemoryNotes;
  /** `GET /api/pins?conv=` */
  pins: BlockPin[];
  /** the model's window in tokens (null: unknown, nothing is trimmed) */
  windowTokens: number | null;
  /** the saved settings as the app's prefs file keeps them (sampling, reasoning, system message ...) */
  settings: JsonObject;
  /** the current date as text (`--date`), or null */
  today: string | null;
}

export interface NormalizeInput extends ChatContext {
  /** the chat's current branch as stored, the new user message last */
  branch: CoreMessage[];
  /** the tools the model is offered: the request's own tool-call history is repaired against them */
  tools: ToolDefinition[];
}

export interface FinalizeInput extends ChatContext {
  /** the run's whole history so far: `normalize`'s messages, then every assistant and tool message the loop added */
  messages: Message[];
  tools: ToolDefinition[];
  model?: string;
}

/** The body of `POST /v1/chat/completions`. `messages` and `tools` are typed; every other field is plain JSON. */
export interface ChatRequestBody {
  messages: Message[];
  tools?: ToolDefinition[];
  [field: string]: Message[] | ToolDefinition[] | JsonValue | undefined;
}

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
