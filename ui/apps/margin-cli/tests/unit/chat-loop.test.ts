import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { runChat } from "../../src/chat.js";
import { Flags } from "../../src/args.js";
import type { CliDeps } from "../../src/cli.js";
import type { LineReader } from "../../src/line-reader.js";

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

function setup(turn: (argv: string[], reader: LineReader, n: number) => Promise<void>) {
  const stdin = new PassThrough();
  const shown: string[] = [];
  const argvs: string[][] = [];
  const readers: LineReader[] = [];
  const deps: CliDeps = { err: () => undefined, out: () => undefined, stdin, stdinIsTTY: true, stdoutIsTTY: true, untilStopped: async () => undefined };
  const done = runChat({
    deps,
    flags: new Flags(new Map()),
    runTurn: async (argv, _out, reader) => {
      argvs.push(argv);
      readers.push(reader);
      await turn(argv, reader, argvs.length);

      return 0;
    },
    storeUrl: "http://127.0.0.1:1",
    write: (text) => shown.push(text),
  });

  return { argvs, done, readers, shown, stdin };
}

describe("chat shares one line reader", () => {
  it("gives every turn the same reader, and an approval is answered through it", async () => {
    let answer: string | null = "unset";
    const t = setup(async (_argv, reader, n) => {
      if (n === 1) {
        const pending = reader.readLine("approve? ");

        await tick();
        t.stdin.write("y\n");
        answer = await pending;
      }
    });

    t.stdin.write("first\n");
    await tick();
    await tick();
    t.stdin.write("second\n");
    await tick();
    t.stdin.write("/quit\n");
    await t.done;
    expect(answer).toBe("y");
    expect(t.readers.length).toBe(2);
    expect(t.readers[0]).toBe(t.readers[1]);
  });

  it("a late y typed during the turn does not approve the next prompt", async () => {
    let answer: string | null = "unset";
    const t = setup(async (_argv, reader) => {
      t.stdin.write("y\n");
      await tick();
      reader.dropBuffered();

      const pending = reader.readLine("approve? ");

      t.stdin.end();
      answer = await pending;
    });

    t.stdin.write("go\n");
    await t.done;
    expect(answer).toBeNull();
  });

  it("/new changes the chat name for the next turn", async () => {
    const t = setup(async () => undefined);

    t.stdin.write("a\n");
    await tick();
    t.stdin.write("/new\n");
    await tick();
    t.stdin.write("b\n");
    await tick();
    t.stdin.write("/quit\n");
    await t.done;

    const conv = (argv: string[]): string | undefined => argv[argv.indexOf("--conv") + 1];

    expect(t.argvs.length).toBe(2);
    expect(conv(t.argvs[0] ?? [])).not.toBe(conv(t.argvs[1] ?? []));
  });
});

describe("chat slash commands that only show something", () => {
  async function typed(lines: string[]) {
    const t = setup(async () => undefined);

    for (const line of lines) {
      t.stdin.write(`${line}\n`);
      await tick();
    }

    t.stdin.write("/quit\n");
    await t.done;

    return t;
  }

  it("/status, /model and /chat print and never reach the model", async () => {
    const t = await typed(["/status", "/model", "/chat"]);
    const text = t.shown.join("");

    expect(t.argvs.length).toBe(0);
    expect(text).toMatch(/model http:\/\/127\.0\.0\.1:8123 · chat chat-[a-z0-9]+ · folder .* · tools v1 · approvals ask · 0 turns/);
    expect(text).toContain("model: http://127.0.0.1:8123");
    expect(text).toMatch(/chat: chat-[a-z0-9]+/);
  });

  it("an unknown one-word command is answered, not sent to the model", async () => {
    const t = await typed(["/hlep"]);

    expect(t.argvs.length).toBe(0);
    expect(t.shown.join("")).toContain("unknown command /hlep");
  });

  it("a path or a sentence that starts with a slash is still a message to the model", async () => {
    const t = await typed(["/etc/hosts what is in this file", "/tmp is full", "/Users/x/notes.md"]);

    expect(t.argvs.length).toBe(3);
  });

  it("/status counts the turns and follows /new", async () => {
    const t = await typed(["hello", "/new", "/status"]);
    const text = t.shown.join("");

    expect(text).toMatch(/1 turn\n/);
    expect(text).toMatch(/chat chat-2-[a-z0-9]+ · folder/);
  });

  it("/clear prints the clear-screen code only", async () => {
    const t = await typed(["/clear"]);

    expect(t.argvs.length).toBe(0);
    expect(t.shown.join("")).toContain("\x1b[2J");
  });
});

describe("chat plain mode", () => {
  it("with plain:true a turn writes no ERASE_STATUS or draw sequence but summary is printed", async () => {
    const stdin = new PassThrough();
    const shown: string[] = [];
    const deps: CliDeps = { err: () => undefined, out: () => undefined, stdin, stdinIsTTY: true, stdoutIsTTY: true, untilStopped: async () => undefined };
    const ev = (v: object) => JSON.stringify(v);
    let t = 0;
    const done = runChat({
      deps,
      flags: new Flags(new Map()),
      plain: true,
      now: () => t,
      runTurn: async (_argv, out) => {
        t += 2000;
        out(`${ev({ event: "tool_call", name: "x" })}\n`);
        out(`${ev({ event: "answer", text: "ok" })}\n`);
        return 0;
      },
      storeUrl: "http://127.0.0.1:1",
      write: (text) => shown.push(text),
    });

    stdin.write("hello\n");
    await tick();
    stdin.write("/quit\n");
    await done;

    const output = shown.join("");
    expect(output).toContain("(2s · 1 tool call)");
    expect(shown.some((s) => s.includes("\x1b[1A"))).toBe(false);
    expect(shown.some((s) => s.includes("\x1b7"))).toBe(false);
    expect(shown.some((s) => s.includes("running x"))).toBe(false);
  });
});
