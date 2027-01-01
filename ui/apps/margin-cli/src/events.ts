// The JSON lines margin-cli prints, one object per event (the agent-core-cli plan (not in this repo) section 4).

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
  /** `ask`: the tool groups on, whether search_chats is offered, and the names of the tools the model is offered */
  tools?: { groups: string[]; searchChats: boolean; offered: string[] };
  /** `ask`: the two folders the file tools reach with no prompt: the chat's own folder in the store, and the current folder (`flag`, `cwd`, or `none` with --no-cwd) */
  folders?: { chat: { path: string; source: "chat-folder" }; current: { path: string | null; source: "flag" | "cwd" | "none" }; list: RunFolder[] };
  /** `ask --tools shell`: how the fenced shell runs (the store's headless fence, the folder the commands start in, the timeout cap in seconds, no network) */
  shell?: { fence: "headless"; startFolder: string; timeoutCap: number; network: false; approval: "ask" | "all" | "auto"; approvalAllowlist: number; grants: string[] };
  /** loud lines about the run (`shell approvals: ALL`) */
  warnings?: string[];
  /** the model's window in tokens, and where it came from (`flag`, or `props` read from the model server) */
  window?: { tokens: number | null; source: "flag" | "props" | "none" };
  /** what the parity test does NOT cover: the request may differ from the app's in these */
  notCovered: string[];
}

/** The longest a shell command may run in margin-cli (seconds): Node's fetch gives up at 300 s, so a longer timeout is cut to this. */
export const SHELL_TIMEOUT_CAP = 280;

/** Added to `notCovered` when the shell is on. */
export const SHELL_NOT_COVERED: string[] = [
  `a shell command's timeout is cut to ${SHELL_TIMEOUT_CAP} s (Node's fetch gives up at 300 s); the app allows up to 600 s`,
  "the shell never runs in the background and never asks: a command that would show the app's outside-the-folder card is refused",
  "the download fence on tool results (a margin-cli chat has no browser downloads)",
];

/** What margin-cli's request is NOT held to the app's for (docs in ui/apps/margin-cli/README.md). Written into every run_start. */
export const PARITY_NOT_COVERED: string[] = [
  "pre-encode requests",
  "title requests to the model",
  "images and attachments",
  "custom JSON beyond the customJson setting",
  "MCP, browser, board, connector and computer-control tools",
  "the summary written by the chat model (compactionUseSummaryModel off)",
  "a mid-run summary saved for a reload",
  "connector notes in the system message",
  "tool results trimmed to fit the window are not remembered between two asks (the app keeps them on the chat, so its next request has the same bytes)",
];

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

/** Why a shell call did not run (or null when it did). */
export type ShellRefusal = "arguments" | "background" | "live-path" | "repeat" | "guard-ask" | "guard-blocked" | "declined" | "guard-unanswered" | "budget" | "store-503" | "store-4xx" | "store-unreachable";

/** One per exec_shell_command call. The output text itself is not printed (it is in the chat and in --dump-requests): only its size and digest. */
export interface ShellEvent {
  event: "shell";
  id: string;
  ran: boolean;
  exitCode: number | null;
  timedOut: boolean;
  fenceRefused: boolean;
  seconds: number;
  outputChars: number;
  outputSha256: string;
  /** processes the store found still running under the command's profile after its sweep (null when no command ran or the store did not say) */
  survivors: number | null;
  /** the store saw a nested git repository or a submodule link introduced by the command (null when no command ran or the store did not say) */
  nested: boolean | null;
  refusal: ShellRefusal | null;
}

/** One folder the file tools can reach in this run: where it came from, and whether it is open or asks the person first (in the terminal). */
export interface RunFolder {
  path: string;
  label: string;
  source: "chat-folder" | "flag" | "cwd" | "project";
  access: "open" | "ask";
}

/** `--shell-approval ask`: a command is waiting for the person (also what a script reads on stdout in the stdin-json channel). */
export interface ApprovalRequestEvent {
  event: "approval_request";
  id: number;
  tool: string;
  command: string;
  folder: string;
  timeoutSec: number;
  grants: string[];
  flagged: string | null;
  /** `folder`: a file tool asks for an ask-first attached folder (`command` is "<tool> <path>", `folder` the attached folder) */
  kind?: "folder";
}

export interface ApprovalAnswerEvent {
  event: "approval_answer";
  id: number;
  decision: "once" | "all" | "remember" | "refuse";
  /** `person`; `remembered` and `approve-all` (no question was asked); `timeout`, `eof`, `invalid` and `aborted` are refusals */
  by: "person" | "remembered" | "approve-all" | "timeout" | "eof" | "invalid" | "aborted";
}

export interface CompactionEvent {
  event: "compaction";
  kind: "auto" | "midrun";
  tokensBefore: number;
  tokensAfter: number;
  summaryChars: number;
  /** the number of the saved episode (an automatic compaction; a mid-run one saves none) */
  episode?: number;
  window: number;
  threshold: number;
}

/** A compaction that did not happen: the summary failed or came back empty. The app rolls back and goes on; margin-cli does too, and says so. */
export interface CompactionFailedEvent {
  event: "compaction_failed";
  kind: "auto" | "midrun";
  error: string;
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
  /** true only when the run ended with exit `complete`: this text is the model's final reply. False: the run was cut (exit `loop`, `stalled`, `turn_limit`, aborted ...) and `text` is the last non-empty thing the model wrote before the stop (often a preamble such as "Let me search again"), or "" when it wrote nothing (`turn_limit`); on an abort or error it is whatever the cut turn had streamed, often empty. */
  final: boolean;
  /** the run's exit word (the same as `run_end.exit`), so a reader can tell a guard's stop from an abort without waiting for `run_end` */
  exit: string;
}

export interface RunEndEvent {
  event: "run_end";
  turns: number;
  toolCalls: number;
  exit: string;
  /** compactions that failed in this run (the run went on without them): not zero means the result is not what a clean run gives */
  compactionFailed?: number;
  /** `--tools shell`: what was asked and answered about approvals in this run */
  /** `--tools shell`: the model created a top-level `.git` in a folder that had none: do not run git there, delete it first */
  modelMadeGit?: boolean;
  shellApprovals?: { mode: "ask" | "all" | "auto"; asked: number; remembered: number; approvedAll: boolean };
}

export interface InfoEvent {
  event: "info";
  command: string;
  data: Record<string, string | number | boolean | string[]>;
}

/** A saved setting the app honours and margin-cli does not: said, so a run is never taken for what it is not. */
export interface SettingIgnoredEvent {
  event: "setting_ignored";
  setting: string;
  value: string | number | boolean;
  why: string;
}

export type CliEvent =
  | SettingIgnoredEvent
  | RunStartEvent
  | RequestEvent
  | ToolCallEvent
  | ToolResultEvent
  | ShellEvent
  | ApprovalRequestEvent
  | ApprovalAnswerEvent
  | CompactionEvent
  | CompactionFailedEvent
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
