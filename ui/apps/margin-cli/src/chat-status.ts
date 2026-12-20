// The live status line of `margin-cli chat`: what the turn is doing right now. Display only: it reads the same JSON event lines `ask` prints and changes nothing in them.
// Pure state: the clock is injected, so tests need no real time. Only events that exist are used: tool_call, tool_result, approval_request, approval_answer, answer, run_end.
// (There is no event for "a compaction has started", only for one that is done, so there is no "summarizing" state.)

import { isRecord, type JsonValue } from "./json.js";

const FRAMES = ["|", "/", "-", "\\"];
/**
 * The status owns its own line and the cursor rests on the line BELOW it, so what the person types is echoed there and is never wiped.
 * First draw: text + newline. Redraw: save the cursor, up one line, clear it, write, restore the cursor (typed text stays). Erase: up one line and clear it.
 */
export const ERASE_STATUS = "\x1b[1A\r\x1b[2K";

// A tool name comes from the model and can carry escape sequences or control characters that would corrupt the terminal.
// Drop ESC sequences (CSI, or ESC plus one character), then every control character (code < 32 or 127), then collapse whitespace.
const ESC_SEQUENCE = /\x1b(?:\[[0-9;:<=>?]*[ -/]*[@-~]|[@-Z\\-_])/g;
const CONTROL = /[\x00-\x1f\x7f]/g;

/** the safe form of a tool name for the status line: cleaned, whitespace collapsed, at most 39 characters plus `…` (`tool` when nothing is left) */
export function cleanToolName(name: string): string {
  const cleaned = name.replace(ESC_SEQUENCE, "").replace(CONTROL, "").replace(/\s+/g, " ").trim();

  return (cleaned.length > 40 ? `${cleaned.slice(0, 39)}…` : cleaned) || "tool";
}
export const drawStatus = (text: string): string => `${text}\n`;
export const redrawStatus = (text: string): string => `\x1b7${ERASE_STATUS}${text}\x1b8`;

/** What the status says when the model has not started to answer 3 s after a request went out, in the live store (the app shares the one model slot). */
export const WAITING_TEXT = "waiting for the model (the app may be using it)";
export const WAITING_MS = 3000;

export type Phase = { kind: "thinking" } | { kind: "tool"; name: string } | { kind: "approval" };

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));

  return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m${String(total % 60).padStart(2, "0")}s`;
}

export class StatusLine {
  private phase: Phase = { kind: "thinking" };
  /** the tool that was running when an approval prompt opened (the prompt is about it) */
  private resume: Phase = { kind: "thinking" };
  private startedAt: number;
  private toolCalls = 0;
  private promptTokens: number | undefined;
  private generatedTokens: number | undefined;

  /** when the last model request went out and no first token has come since (null: none pending) */
  private requestAt: number | null = null;

  constructor(
    private readonly now: () => number,
    /** the live store: the wait for the model is named after 3 s */
    private readonly live = false,
  ) {
    this.startedAt = now();
  }

  /** a new turn starts: the clock and the counts begin again */
  reset(): void {
    this.phase = { kind: "thinking" };
    this.resume = this.phase;
    this.startedAt = this.now();
    this.toolCalls = 0;
    this.promptTokens = undefined;
    this.generatedTokens = undefined;
    this.requestAt = null;
  }

  onEvent(line: string): void {
    let parsed: object | null;

    try {
      const value: object | null = JSON.parse(line);

      parsed = value;
    } catch {
      return;
    }

    if (parsed === null || typeof parsed !== "object") return;

    const event = new Map(Object.entries(parsed));
    const kind = event.get("event");

    if (kind === "request") this.requestAt = this.now();
    else if (kind === "info" && isFirstToken(event.get("data"))) this.requestAt = null;
    else if (kind === "answer") this.requestAt = null;

    if (kind === "tool_call") {
      this.toolCalls += 1;
      this.phase = { kind: "tool", name: String(event.get("name") ?? "tool") };
    } else if (kind === "tool_result") this.phase = { kind: "thinking" };
    else if (kind === "approval_request") {
      this.resume = this.phase;
      this.phase = { kind: "approval" };
    } else if (kind === "approval_answer") this.phase = this.resume;
    else if (kind === "answer") {
      const promptN = event.get("promptN");
      const predictedN = event.get("predictedN");

      if (typeof promptN === "number") this.promptTokens = promptN;
      if (typeof predictedN === "number") this.generatedTokens = predictedN;
    }
  }

  /** the prompt owns the terminal: nothing may be drawn */
  get hidden(): boolean {
    return this.phase.kind === "approval";
  }

  /** the one line to draw now (no clear codes), or null when nothing may be drawn */
  render(nowMs: number = this.now()): string | null {
    if (this.hidden) return null;

    const waiting = this.live && this.phase.kind === "thinking" && this.requestAt !== null && nowMs - this.requestAt >= WAITING_MS;
    const doing = this.phase.kind === "tool" ? `running ${cleanToolName(this.phase.name)}` : waiting ? WAITING_TEXT : "thinking";
    const frame = FRAMES[Math.floor((nowMs - this.startedAt) / 1000) % FRAMES.length] ?? "|";
    const calls = this.toolCalls === 0 ? "" : ` · ${this.toolCalls} tool call${this.toolCalls === 1 ? "" : "s"}`;

    return `${frame} ${doing} · ${formatElapsed(nowMs - this.startedAt)}${calls}`;
  }

  /** the one line after a turn: seconds, tool calls, and the LAST model step's token counts (the answer event covers only that step) when they are not both 0 or missing */
  summary(nowMs: number = this.now()): string {
    const parts = [formatElapsed(nowMs - this.startedAt), `${this.toolCalls} tool call${this.toolCalls === 1 ? "" : "s"}`];

    const prompt = this.promptTokens ?? 0;
    const generated = this.generatedTokens ?? 0;

    if (prompt > 0 || generated > 0) parts.push(`last step: ${prompt} prompt + ${generated} generated tokens`);

    return `  (${parts.join(" · ")})`;
  }
}

/** The `info` event `ask` emits (live store only) when the first piece of a reply arrives: `data.firstToken`. */
function isFirstToken(data: JsonValue | undefined): boolean {
  return data !== undefined && isRecord(data) && data.firstToken === true;
}
