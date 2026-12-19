// Turns the approval flags into the run's approval gate, before anything is sent to the store (a bad combination is a usage error, exit 2).
import { UsageError, type Flags } from "./args.js";
import { type ApprovalChannel, ApprovalGate, approvalChannel, shellApprovalMode, type ShellApprovalMode, stdinJsonResponder, ttyResponder } from "./approval.js";
import { lineReader, type LineReader } from "./approval-input.js";
import type { EventSink } from "./events.js";

export interface ApprovalDeps {
  /** where the person's answers are read from (the process's stdin; tests give their own) */
  stdin?: NodeJS.ReadableStream;
  stdinIsTTY?: boolean;
  stdoutIsTTY?: boolean;
  err(text: string): void;
}

export interface ApprovalSetup {
  mode: ShellApprovalMode;
  gate: ApprovalGate | null;
  close(): void;
}

export const APPROVAL_FLAGS = ["shell-approval", "approval-timeout", "approval-channel"];

export function approvalSetup(flags: Flags, deps: ApprovalDeps, sink: EventSink, shell: boolean): ApprovalSetup | null {
  const given = APPROVAL_FLAGS.filter((name) => flags.string(name) !== undefined || flags.number(name) !== undefined);

  if (!shell) {
    if (given.length) throw new UsageError(`--${given[0]} only applies with --tools shell`);

    return null;
  }

  const terminal = deps.stdinIsTTY === true && deps.stdoutIsTTY === true;
  const mode = shellApprovalMode(flags.string("shell-approval"), terminal);
  const channel: ApprovalChannel = approvalChannel(flags.string("approval-channel"));
  const seconds = flags.number("approval-timeout");

  if (seconds !== undefined && !(seconds > 0)) throw new UsageError("--approval-timeout must be a positive number of seconds");

  if (mode !== "ask" && (flags.string("approval-channel") !== undefined || seconds !== undefined)) throw new UsageError(`--approval-channel and --approval-timeout only apply with --shell-approval ask (the mode is ${mode})`);

  if (mode === "auto") return { close: () => undefined, gate: null, mode };

  if (mode === "all") {
    deps.err("margin-cli: shell approvals: ALL. Every command that stays inside the working folder runs without asking. The fence and the guard still apply.\n");

    return { close: () => undefined, gate: new ApprovalGate("all", null, sink), mode };
  }

  if (channel === "tty" && !terminal) throw new UsageError("--shell-approval ask needs a terminal on stdin and stdout; without one, use --approval-channel stdin-json (a script answers), --shell-approval auto, or --shell-approval all");

  if (!deps.stdin) throw new UsageError("--shell-approval ask has no input to read answers from");

  const reader: LineReader = lineReader(deps.stdin);
  const timeoutMs = seconds === undefined ? null : seconds * 1000;
  const responder = channel === "tty" ? ttyResponder(reader, deps.err, timeoutMs) : stdinJsonResponder(reader, timeoutMs);

  return { close: () => reader.close(), gate: new ApprovalGate("ask", responder, sink), mode };
}
