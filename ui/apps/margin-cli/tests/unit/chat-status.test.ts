import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { ERASE_STATUS, StatusLine, cleanToolName, drawStatus, formatElapsed, redrawStatus } from "../../src/chat-status.js";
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

  it("summary hides tokens when both are 0 or missing, and words them as the last step", () => {
    const status = new StatusLine(() => 0);

    status.onEvent(ev({ event: "answer", predictedN: 0, promptN: 0, text: "" }));
    expect(status.summary(1000)).toBe("  (1s · 0 tool calls)");
    status.onEvent(ev({ event: "answer", predictedN: 40, promptN: 900, text: "hi" }));
    expect(status.summary(1000)).toContain("last step: 900 prompt + 40 generated tokens");
  });

  it("summary has seconds and calls, and token counts only when an answer event carried them", () => {
    const status = new StatusLine(() => 0);

    status.onEvent(ev({ event: "tool_call", name: "x" }));
    expect(status.summary(12_000)).toBe("  (12s · 1 tool call)");
    status.onEvent(ev({ event: "answer", predictedN: 40, promptN: 900, text: "hi" }));
    expect(status.summary(12_000)).toBe("  (12s · 1 tool call · last step: 900 prompt + 40 generated tokens)");
  });
});

describe("cleanToolName keeps a model-chosen tool name safe for the terminal", () => {
  it("removes escape sequences and control characters", () => {
    expect(cleanToolName("se\x1b[2Jarch\x00_file\x07\x1b[1A")).toBe("search_file");
  });

  it("collapses whitespace and trims", () => {
    expect(cleanToolName("  read \t the\n file  ")).toBe("read the file");
  });

  it("cuts a name longer than 40 characters to 39 characters plus an ellipsis", () => {
    const cut = cleanToolName("a".repeat(100));

    expect(cut).toBe(`${"a".repeat(39)}…`);
    expect(cut.length).toBe(40);
    expect(cleanToolName("a".repeat(40))).toBe("a".repeat(40));
  });

  it("leaves a 10-character plain name unchanged", () => {
    expect(cleanToolName("exec_shell")).toBe("exec_shell");
  });

  it("shows `tool` when nothing is left after cleaning", () => {
    expect(cleanToolName("\x1b[2J\x07\x1b")).toBe("tool");
    expect(cleanToolName("")).toBe("tool");
  });

  it("the status line draws the cleaned name, never a raw control character", () => {
    const status = new StatusLine(() => 0);

    status.onEvent(ev({ event: "tool_call", name: "se\x1b[2Jarch\x00_file\x07" }));
    const line = status.render(0);

    expect(line).toContain("running search_file");
    expect(line).not.toMatch(/[\x00-\x1f\x7f]/);
  });
});

function chatWith(options: { tty: boolean; lines: string[]; ticks?: number; throwAfter?: boolean; typeAheadAfterFirst?: boolean }) {
  const stdin = new PassThrough();
  const shown: string[] = [];
  let t = 0;
  let tick: () => void = () => undefined;
  const cleared: number[] = [];
  let started = 0;
  const deps: CliDeps = { err: () => undefined, out: () => undefined, stdin, stdinIsTTY: true, stdoutIsTTY: options.tty, untilStopped: async () => undefined };
  const done = runChat({
    deps,
    every: (fn) => {
      tick = fn;
      started += 1;

      return () => {
        cleared.push(started);
      };
    },
    flags: new Flags(new Map()),
    now: () => t,
    runTurn: async (_argv, out) => {
      for (const line of options.lines) {
        t += 2000;
        tick();
        out(`${line}\n`);

        if (options.typeAheadAfterFirst === true) {
          stdin.write("typed ahead\n");
          shown.push("<<typed>>");
          await new Promise((resolve) => setTimeout(resolve, 10));
          options.typeAheadAfterFirst = false;
        }
      }

      if (options.throwAfter === true) throw new Error("boom");

      return 0;
    },
    storeUrl: "http://127.0.0.1:1",
    write: (text) => shown.push(text),
  });

  stdin.write("hello\n");

  return { cleared, done, shown, stdin };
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
    expect(out[toolAt - 1]).toBe(ERASE_STATUS);
    expect(out.join("")).toContain("(4s · 1 tool call)");
  });

  it("draws nothing when stdout is not a terminal... chat refuses to start", async () => {
    const c = chatWith({ lines: [], tty: false });

    expect(await c.done).not.toBe(0);
    expect(c.shown.join("")).not.toContain("thinking");
  });

  it("the first draw ends in a newline (cursor below the status); redraws save and restore the cursor and never touch the line below", async () => {
    const c = chatWith({ lines: [ev({ event: "tool_call", name: "x" }), ev({ event: "tool_result", name: "x" })], tty: true });

    await settle();
    c.stdin.write("/quit\n");
    await c.done;

    expect(c.shown).toContain(drawStatus("| thinking · 0s"));
    expect(c.shown.some((x) => x.startsWith("\x1b7\x1b[1A") && x.endsWith("\x1b8"))).toBe(true);
    expect(c.shown.filter((x) => x.includes("\r\x1b[2K") && !x.startsWith("\x1b7") && x !== ERASE_STATUS)).toEqual([]);
    expect(redrawStatus("s")).toBe(`\x1b7${ERASE_STATUS}s\x1b8`);
  });

  it("a line typed ahead freezes the status: no redraw or erase afterwards, so typed text is never erased", async () => {
    const c = chatWith({ lines: [ev({ event: "tool_call", name: "a" }), ev({ event: "tool_call", name: "b" })], tty: true, typeAheadAfterFirst: true });

    await settle();
    c.stdin.write("/quit\n");
    await c.done;

    const from = c.shown.indexOf("<<typed>>") + 1;
    const after = c.shown.slice(from, c.shown.findIndex((x, i) => i >= from && x.includes("tool calls)")));

    expect(after.some((x) => x.includes("· b"))).toBe(true);
    expect(after.filter((x) => x.includes("\x1b[1A") || x.includes("\x1b[2K"))).toEqual([]);
    expect(c.shown.join("")).toContain("(4s · 2 tool calls)");
  });

  it("erase never eats a typed-ahead line: with a line buffered in the reader, no ERASE_STATUS is written", async () => {
    const stdin = new PassThrough();
    const shown: string[] = [];
    const controller = new AbortController();
    let emit: ((text: string) => void) | undefined;
    let reader: { buffered(): number } | undefined;
    let release: () => void = () => undefined;
    const deps: CliDeps = { err: () => undefined, out: () => undefined, signal: controller.signal, stdin, stdinIsTTY: true, stdoutIsTTY: true, untilStopped: async () => undefined };
    const done = runChat({
      deps,
      every: () => () => undefined,
      flags: new Flags(new Map()),
      now: () => 0,
      runTurn: async (_argv, out, lineReader) => {
        emit = out;
        reader = lineReader;
        await new Promise<void>((resolve) => {
          release = resolve;
        });

        return 0;
      },
      storeUrl: "http://127.0.0.1:1",
      write: (text) => shown.push(text),
    });

    stdin.write("hello\n");
    await settle();
    expect(shown.some((x) => x.includes("thinking"))).toBe(true); // the status line is drawn, and no tick runs from here on

    stdin.write("typed ahead\n");
    await settle(); // the line sits in the reader's buffer; `draw` never runs, so only `erase` can still see it
    expect(reader?.buffered()).toBe(1);

    const mark = shown.length;
    emit?.("plain output line\n");
    release();
    controller.abort();
    await settle(); // the turn ends: the `erase` in `finally` runs, then the loop stops on the aborted signal

    const end = shown.findIndex((x, i) => i >= mark && x.startsWith("  ("));
    const writes = shown.slice(mark, end);

    expect(end).toBeGreaterThan(mark);
    expect(writes).toContain("plain output line\n");
    expect(writes.filter((x) => x === ERASE_STATUS)).toEqual([]);

    await done;
  });

  it("an error written during the turn erases the status first, and no second erase comes before the summary", async () => {
    const stdin = new PassThrough();
    const events: string[] = [];
    const deps: CliDeps = { err: (text) => events.push(text), out: () => undefined, stdin, stdinIsTTY: true, stdoutIsTTY: true, untilStopped: async () => undefined };
    const done = runChat({
      deps,
      every: () => () => undefined,
      flags: new Flags(new Map()),
      now: () => 0,
      runTurn: async (_argv, _out, _lineReader, err) => {
        await settle(); // the status line is drawn by now
        err?.("boom\n");
        stdin.write("/quit\n"); // the turn ends after this

        return 0;
      },
      storeUrl: "http://127.0.0.1:1",
      write: (text) => events.push(text),
    });

    stdin.write("hello\n");
    await done;

    const boomAt = events.indexOf("boom\n");

    expect(boomAt).toBeGreaterThan(0);
    expect(events[boomAt - 1]).toBe(ERASE_STATUS);
    const summaryAt = events.findIndex((x, i) => i > boomAt && x.startsWith("  ("));

    expect(summaryAt).toBeGreaterThan(boomAt);
    expect(events.slice(boomAt + 1, summaryAt).filter((x) => x === ERASE_STATUS)).toEqual([]);
  });

  it("the interval is cleared when the turn ends, and also when runTurn throws", async () => {
    const ok = chatWith({ lines: [], tty: true });

    await settle();
    ok.stdin.write("/quit\n");
    await ok.done;
    expect(ok.cleared).toEqual([1]);

    const bad = chatWith({ lines: [], throwAfter: true, tty: true });

    bad.done.catch(() => undefined);

    await settle();
    bad.stdin.write("/quit\n");
    await expect(bad.done).rejects.toThrow("boom");
    expect(bad.cleared).toEqual([1]);
  });

  it("an approval prompt is never drawn over: no status text after approval_request until the answer", async () => {
    const c = chatWith({ lines: [ev({ event: "tool_call", name: "exec_shell_command" }), ev({ event: "approval_request", id: 1 })], tty: true });

    await settle();
    c.stdin.write("/quit\n");
    await c.done;

    const at = c.shown.findIndex((x) => x.includes("running exec_shell_command"));
    const after = c.shown.slice(at + 1).filter((x) => x.includes("thinking") || x.includes("running"));

    expect(after).toEqual([]);
    expect(c.shown[at + 1]).toBe(ERASE_STATUS);
  });
});
