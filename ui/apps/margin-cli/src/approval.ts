// Human approval for the shell (`--shell-approval ask|all|auto`). A yes (or `all`) lets that one command read and write anywhere on the Mac that macOS allows,
// outside the working folder and Margin's own data included (C-474); the network, sudo and signalling other processes stay closed. `auto` has no person and
// never gets this. The answer comes from the terminal or from the stdin JSON channel of the process owner, never from the model, and every doubt
// (no answer, a timeout, bad JSON, an unknown word) is a refusal.
import { UsageError } from "./args.js";
import type { ApprovalAnswerEvent, ApprovalRequestEvent, EventSink } from "./events.js";
import { type LineReader } from "./approval-input.js";
import { isRecord, tryParseJson } from "./json.js";

export type ShellApprovalMode = "ask" | "all" | "auto";
export type ApprovalDecision = "once" | "all" | "remember" | "refuse";
export type ApprovalChannel = "tty" | "stdin-json";
/** Who or what gave the answer, for the event: the person, a timeout, the end of input, an answer that was not valid, the abort of the run. */
export type AnswerSource = "person" | "timeout" | "eof" | "invalid" | "aborted";

export interface ApprovalRequest {
  id: number;
  tool: string;
  command: string;
  folder: string;
  timeoutSec: number;
  /** the owner's grants in force for this run (none exist yet in this build: said as an empty list) */
  grants: string[];
  /** what the guard flagged, in plain words (paths outside the working folder, live Margin folders, private data), or null when it flagged nothing */
  flagged: string | null;
  /** `folder`: a file tool wants to use an attached folder that is ask-first (`command` is the tool and the path, `folder` the attached folder); absent: a shell command */
  kind?: "folder";
}

export interface Responder {
  answer(request: ApprovalRequest, signal?: AbortSignal): Promise<{ decision: ApprovalDecision; source: AnswerSource }>;
}

/** `--shell-approval`: the default is `ask` with a terminal on both stdin and stdout, and `auto` without one. */
export function shellApprovalMode(flag: string | undefined, hasTerminal: boolean): ShellApprovalMode {
  if (flag === undefined) return hasTerminal ? "ask" : "auto";

  if (flag === "ask" || flag === "all" || flag === "auto") return flag;

  throw new UsageError(`--shell-approval must be ask, all or auto, got "${flag}"`);
}

export function approvalChannel(flag: string | undefined): ApprovalChannel {
  if (flag === undefined || flag === "tty") return "tty";

  if (flag === "stdin-json") return "stdin-json";

  throw new UsageError(`--approval-channel must be tty or stdin-json, got "${flag}"`);
}

/**
 * Text on one line, safe to print: every control character (a newline, a carriage return, an escape sequence), every Unicode format character (bidi
 * controls such as U+202E, zero-width characters), the line and paragraph separators, every space that is not a plain space (U+00A0, U+3000 ...), the Hangul
 * fillers, private-use and unassigned code points are written out as `\n`, `\r`,
 * `\t`, `\xNN` or `\uNNNN`, so nothing in a command can redraw the screen, reorder the text or start a line of its own.
 */
export function escapeText(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Cs}\u3164\u115f\u1160\uffa0]|(?! )\p{Zs}/gu, (c) => {
    if (c === "\n") return "\\n";

    if (c === "\r") return "\\r";

    if (c === "\t") return "\\t";

    const code = c.codePointAt(0) ?? 0;

    return code <= 0xff ? `\\x${code.toString(16).padStart(2, "0")}` : code <= 0xffff ? `\\u${code.toString(16).padStart(4, "0")}` : `\\u{${code.toString(16)}}`;
  });
}

/** Kept under its old name for the folder and grants lines. */
export const safeForTerminal = escapeText;

/** The whole command, every line behind a visible marker and a number, so no line of it can pass for a line of the prompt (`  command: ls` becomes `  |  7| command: ls`). */
export function commandBlock(command: string): string[] {
  const lines = command.split(/\r\n|\n|\r/);
  const width = String(lines.length).length;

  return lines.map((line, i) => `  |${String(i + 1).padStart(width, " ")}| ${escapeText(line)}`);
}

/** The question for an ask-first attached folder: which tool, which path, which folder. A yes opens the whole folder for the rest of the run. */
export function folderPromptText(request: ApprovalRequest): string {
  return [
    "",
    `margin-cli wants to use a folder attached to this project that asks first (${escapeText(request.tool)}):`,
    `  folder:  ${escapeText(request.folder)}`,
    `  wants:   ${escapeText(request.command)}`,
    "A yes opens this folder (read and change files) for the rest of this run.",
    "  [y] allow this folder   [a] approve ALL (every folder and command for the rest of this run)   [n] refuse",
    "answer: ",
  ].join("\n");
}

export function promptText(request: ApprovalRequest): string {
  if (request.kind === "folder") return folderPromptText(request);

  const lines = request.command.split(/\r\n|\n|\r/).length;

  return [
    "",
    `margin-cli wants to run this shell command (${lines} line${lines === 1 ? "" : "s"}, ${[...request.command].length} characters, shown in full; every line starts with | and a number):`,
    ...commandBlock(request.command),
    `  folder:  ${escapeText(request.folder)}`,
    `  timeout: ${request.timeoutSec} s`,
    ...(request.flagged === null ? [] : [`  flagged:  ${escapeText(request.flagged)}`]),
    `  grants in force: ${request.grants.length ? request.grants.map(escapeText).join(", ") : "none"}`,
    "A yes lets this command read and write anywhere on this Mac that macOS allows, outside the working folder and Margin's own data too. The network, sudo and signalling other processes stay closed unless you granted them.",
    "  [y] run it once   [a] approve ALL commands for the rest of this run (outside the folder too)   [r] run it and remember this exact command   [n] refuse",
    "answer: ",
  ].join("\n");
}

const TTY_WORDS: Record<string, ApprovalDecision> = { a: "all", n: "refuse", r: "remember", y: "once" };
const MAX_TRIES = 3;

/** Asks on the terminal: the prompt goes to `write` (stderr; stdout carries the events), the answer is a line of `reader`. */
export function ttyResponder(reader: LineReader, write: (text: string) => void, timeoutMs: number | null): Responder {
  return {
    async answer(request, signal) {
      // an answer typed (or still buffered) before THIS question was shown answers an earlier one: it is thrown away, never applied to this command
      reader.drain();
      write(`${promptText(request)}`);

      for (let tries = 0; tries < MAX_TRIES; tries++) {
        const line = await reader.next(timeoutMs, signal);

        if (line.kind === "timeout") return reader.drain(), { decision: "refuse", source: "timeout" };

        if (line.kind === "eof") return { decision: "refuse", source: "eof" };

        if (line.kind === "aborted") return reader.drain(), { decision: "refuse", source: "aborted" };

        const decision = TTY_WORDS[line.text.trim().toLowerCase()];

        if (decision !== undefined) return { decision, source: "person" };

        write("answer y, a, r or n: ");
      }

      return { decision: "refuse", source: "invalid" };
    },
  };
}

const JSON_DECISIONS: readonly ApprovalDecision[] = ["once", "all", "remember", "refuse"];

/** Asks a script that owns the process: the request is the `approval_request` event on stdout; the answer is ONE line `{"approval":N,"decision":"once|all|remember|refuse"}`. */
export function stdinJsonResponder(reader: LineReader, timeoutMs: number | null): Responder {
  return {
    async answer(request, signal) {
      const line = await reader.next(timeoutMs, signal);

      if (line.kind === "timeout") return { decision: "refuse", source: "timeout" };

      if (line.kind === "eof") return { decision: "refuse", source: "eof" };

      if (line.kind === "aborted") return { decision: "refuse", source: "aborted" };

      const body = tryParseJson(line.text);
      const decision = body !== null && isRecord(body) && body.approval === request.id ? JSON_DECISIONS.find((d) => d === body.decision) : undefined;

      return decision === undefined ? { decision: "refuse", source: "invalid" } : { decision, source: "person" };
    },
  };
}

export interface ApprovalSummary {
  mode: ShellApprovalMode;
  asked: number;
  remembered: number;
  approvedAll: boolean;
}

/** One run's approval state: what was approved for all, and the commands remembered by their exact text. Not kept after the run. */
export class ApprovalGate {
  private nextId = 1;
  private asked = 0;
  private approvedAll: boolean;
  private readonly remembered = new Set<string>();

  constructor(
    readonly mode: "ask" | "all",
    private readonly responder: Responder | null,
    private readonly sink: EventSink,
    private grants: string[] = [],
    private readonly onApproveAll?: () => void,
  ) {
    this.approvedAll = mode === "all";
  }

  /** the grants the store reported at launch: shown in every prompt and request */
  setGrants(grants: string[]): void {
    this.grants = grants;
  }

  summary(): ApprovalSummary {
    return { approvedAll: this.approvedAll, asked: this.asked, mode: this.mode, remembered: this.remembered.size };
  }

  /** True when a file tool may use an ask-first attached folder (for the rest of the run: the caller keeps the yes). Same answers, events and rules as a command; `all` covers it. */
  reviewFolder(tool: string, target: string, folder: string, signal?: AbortSignal): Promise<boolean> {
    return this.review(`${tool} ${target}`, folder, 0, signal, null, "folder", tool);
  }

  /** True when the command may run. Anything but a clear yes from the responder is false. */
  async review(command: string, folder: string, timeoutSec: number, signal?: AbortSignal, flagged: string | null = null, kind?: "folder", tool = "exec_shell_command"): Promise<boolean> {
    const id = this.nextId++;
    const answered = (decision: ApprovalDecision, by: AnswerSource | "remembered" | "approve-all"): void => {
      const event: ApprovalAnswerEvent = { by, decision, event: "approval_answer", id };

      this.sink.emit(event);
    };

    if (this.approvedAll) return answered("all", "approve-all"), true;

    if (this.remembered.has(command)) return answered("remember", "remembered"), true;

    if (this.responder === null) return answered("refuse", "eof"), false;

    const request: ApprovalRequest = { command, flagged, folder, grants: this.grants, id, timeoutSec, tool, ...(kind ? { kind } : {}) };
    const event: ApprovalRequestEvent = { ...request, event: "approval_request" };

    this.asked++;
    this.sink.emit(event);

    const { decision, source } = await this.responder.answer(request, signal);

    answered(decision, source);

    if (decision === "refuse") return false;

    if (decision === "all") {
      this.approvedAll = true;
      this.onApproveAll?.();
    }

    if (decision === "remember") this.remembered.add(command);

    return true;
  }
}
