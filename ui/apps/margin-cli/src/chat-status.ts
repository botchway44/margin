// The live status line of `margin-cli chat`: what the turn is doing right now. Display only: it reads the same JSON event lines `ask` prints and changes nothing in them.
// Pure state: the clock is injected, so tests need no real time. Only events that exist are used: tool_call, tool_result, approval_request, approval_answer, answer, run_end.
// (There is no event for "a compaction has started", only for one that is done, so there is no "summarizing" state.)

const FRAMES = ["|", "/", "-", "\\"];
/** carriage return + erase the whole line */
export const CLEAR_LINE = "\r\x1b[2K";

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

  constructor(private readonly now: () => number) {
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
  }

  onEvent(line: string): void {
    let event: Record<string, unknown>;

    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    const kind = event.event;

    if (kind === "tool_call") {
      this.toolCalls += 1;
      this.phase = { kind: "tool", name: String(event.name ?? "tool") };
    } else if (kind === "tool_result") this.phase = { kind: "thinking" };
    else if (kind === "approval_request") {
      this.resume = this.phase;
      this.phase = { kind: "approval" };
    } else if (kind === "approval_answer") this.phase = this.resume;
    else if (kind === "answer") {
      if (typeof event.promptN === "number") this.promptTokens = event.promptN;
      if (typeof event.predictedN === "number") this.generatedTokens = event.predictedN;
    }
  }

  /** the prompt owns the terminal: nothing may be drawn */
  get hidden(): boolean {
    return this.phase.kind === "approval";
  }

  /** the one line to draw now (no clear codes), or null when nothing may be drawn */
  render(nowMs: number = this.now()): string | null {
    if (this.hidden) return null;

    const doing = this.phase.kind === "tool" ? `running ${this.phase.name}` : "thinking";
    const frame = FRAMES[Math.floor((nowMs - this.startedAt) / 1000) % FRAMES.length] ?? "|";
    const calls = this.toolCalls === 0 ? "" : ` · ${this.toolCalls} tool call${this.toolCalls === 1 ? "" : "s"}`;

    return `${frame} ${doing} · ${formatElapsed(nowMs - this.startedAt)}${calls}`;
  }

  /** the one line after a turn: seconds, tool calls, and the token counts only when an answer event carried them */
  summary(nowMs: number = this.now()): string {
    const parts = [formatElapsed(nowMs - this.startedAt), `${this.toolCalls} tool call${this.toolCalls === 1 ? "" : "s"}`];

    if (this.promptTokens !== undefined && this.generatedTokens !== undefined) parts.push(`${this.promptTokens} prompt + ${this.generatedTokens} generated tokens`);

    return `  (${parts.join(" · ")})`;
  }
}
