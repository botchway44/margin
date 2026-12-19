import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { CLEAR_LINE, StatusLine, formatElapsed } from "../../src/chat-status.js";
import { runChat } from "../../src/chat.js";
import { Flags } from "../../src/args.js";
import type { CliDeps } from "../../src/cli.js";

const ev = (value: object): string => JSON.stringify(value);

describe("StatusLine", () => {
  it("goes thinking -> running a tool -> thinking, and counts the calls", () => {
    let t = 1000;
    const status = new StatusLine(() => t);

    expect(status.render(t)).toBe("| thinking · 0s");
    status.onEvent(ev({ event: "tool_call", name: "read_file" }));
    t += 3000;
    expect(status.render(t)).toBe("\\ running read_file · 3s · 1 tool call");
    status.onEvent(ev({ event: "tool_result", name: "read_file" }));
    expect(status.render(t)).toContain("thinking · 3s · 1 tool call");
    status.onEvent(ev({ event: "tool_call", name: "grep" }));
    expect(status.render(t)).toContain("2 tool calls");
  });

  it("formats elapsed seconds and minutes", () => {
    expect(formatElapsed(0)).toBe("0s");
    expect(formatElapsed(59_999)).toBe("59s");
    expect(formatElapsed(61_000)).toBe("1m01s");
  });

  it("an open approval prompt hides the line, and the tool comes back after the answer", () => {
    const status = new StatusLine(() => 0);

    status.onEvent(ev({ event: "tool_call", name: "exec_shell_command" }));
    status.onEvent(ev({ event: "approval_request", id: 1 }));
    expect(status.hidden).toBe(true);
    expect(status.render(5000)).toBeNull();
    status.onEvent(ev({ by: "person", decision: "once", event: "approval_answer", id: 1 }));
    expect(status.render(5000)).toContain("running exec_shell_command");
  });

  it("ignores lines that are not events", () => {
    const status = new StatusLine(() => 0);

    status.onEvent("not json");
    expect(status.render(0)).toBe("| thinking · 0s");
  });

  it("summary has seconds and calls, and token counts only when an answer event carried them", () => {
    const status = new StatusLine(() => 0);

    status.onEvent(ev({ event: "tool_call", name: "x" }));
    expect(status.summary(12_000)).toBe("  (12s · 1 tool call)");
    status.onEvent(ev({ event: "answer", predictedN: 40, promptN: 900, text: "hi" }));
    expect(status.summary(12_000)).toBe("  (12s · 1 tool call · 900 prompt + 40 generated tokens)");
  });
});

function chatWith(options: { tty: boolean; lines: string[]; ticks?: number }) {
  const stdin = new PassThrough();
  const shown: string[] = [];
  let t = 0;
  let tick: () => void = () => undefined;
  const deps: CliDeps = { err: () => undefined, out: () => undefined, stdin, stdinIsTTY: true, stdoutIsTTY: options.tty, untilStopped: async () => undefined };
  const done = runChat({
    deps,
    every: (fn) => {
      tick = fn;

      return () => undefined;
    },
    flags: new Flags(new Map()),
    now: () => t,
    runTurn: async (_argv, out) => {
      for (const line of options.lines) {
        t += 2000;
        tick();
        out(`${line}\n`);
      }

      return 0;
    },
    storeUrl: "http://127.0.0.1:1",
    write: (text) => shown.push(text),
  });

  stdin.write("hello\n");

  return { done, shown, stdin };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

describe("chat draws the status line", () => {
  it("clears the line before a normal line, and ends with a summary", async () => {
    const c = chatWith({ lines: [ev({ arguments: "{\"path\":\"a.txt\"}", event: "tool_call", name: "read_file" }), ev({ event: "answer", text: "done" })], tty: true });

    await settle();
    c.stdin.write("/quit\n");
    await c.done;

    const out = c.shown;
    const toolAt = out.findIndex((x) => x.includes("· read_file a.txt"));

    expect(out.some((x) => x.includes("running read_file"))).toBe(true);
    expect(out[toolAt - 1]).toBe(CLEAR_LINE);
    expect(out.join("")).toContain("(4s · 1 tool call)");
  });

  it("draws nothing when stdout is not a terminal... chat refuses to start", async () => {
    const c = chatWith({ lines: [], tty: false });

    expect(await c.done).not.toBe(0);
    expect(c.shown.join("")).not.toContain("thinking");
  });

  it("an approval prompt is never drawn over: no status text after approval_request until the answer", async () => {
    const c = chatWith({ lines: [ev({ event: "tool_call", name: "exec_shell_command" }), ev({ event: "approval_request", id: 1 })], tty: true });

    await settle();
    c.stdin.write("/quit\n");
    await c.done;

    const at = c.shown.findIndex((x) => x.includes("running exec_shell_command"));
    const after = c.shown.slice(at + 1).filter((x) => x.includes("thinking") || x.includes("running"));

    expect(after).toEqual([]);
    expect(c.shown[at + 1]).toBe(CLEAR_LINE);
  });
});
