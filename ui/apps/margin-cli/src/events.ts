// The JSON lines margin-cli prints, one object per event (docs/plans/agent-core-cli.md section 4).

export interface RunStartEvent {
  event: "run_start";
  cli: "margin-cli";
  command: string;
  versions: { cli: string; agentCore: string; node: string };
  /** Set by `ingest`: its assistant text comes from a file, never from the chat model, a path the app never takes. */
  feed?: "ingest";
  flags: Record<string, string | number | boolean | string[]>;
  store?: { url: string; build?: string };
  model?: { url: string };
}

export interface RequestEvent {
  event: "request";
  /** sha256 of the request body with its keys sorted */
  sha256: string;
  estimatedTokens: number;
  messages: number;
  tools: number;
  /** where --dump-requests wrote it */
  file?: string;
}

export interface ToolCallEvent {
  event: "tool_call";
  id: string;
  name: string;
  arguments: string;
}

export interface ToolResultEvent {
  event: "tool_result";
  id: string;
  name: string;
  chars: number;
  isError: boolean;
  refused: boolean;
}

export interface CompactionEvent {
  event: "compaction";
  kind: "auto";
  tokensBefore: number;
  tokensAfter: number;
  summaryChars: number;
  episode: number;
  window: number;
  threshold: number;
}

export interface PinsEvent {
  event: "pins";
  added: number;
  moved: number;
  skipped: string | null;
  error?: string;
}

export interface AnswerEvent {
  event: "answer";
  text: string;
  promptN: number;
  predictedN: number;
  ms: number;
}

export interface RunEndEvent {
  event: "run_end";
  turns: number;
  toolCalls: number;
  exit: string;
}

export interface InfoEvent {
  event: "info";
  command: string;
  data: Record<string, string | number | boolean | string[]>;
}

export type CliEvent =
  | RunStartEvent
  | RequestEvent
  | ToolCallEvent
  | ToolResultEvent
  | CompactionEvent
  | PinsEvent
  | AnswerEvent
  | RunEndEvent
  | InfoEvent;

export interface EventSink {
  emit(event: CliEvent): void;
}

/** Writes each event as one line of JSON. */
export function jsonLines(write: (line: string) => void): EventSink {
  return { emit: (event) => write(`${JSON.stringify(event)}\n`) };
}

/** Keeps the events, for tests. */
export function collector(): EventSink & { events: CliEvent[] } {
  const events: CliEvent[] = [];

  return { emit: (event) => void events.push(event), events };
}
