import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { runChat } from "../../src/chat.js";
import { Flags } from "../../src/args.js";
import type { CliDeps } from "../../src/cli.js";
import type { LineReader } from "../../src/line-reader.js";

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

function setup(turn: (argv: string[], reader: LineReader, n: number, out: (chunk: string) => void) => Promise<void>, flags: Flags = new Flags(new Map())) {
  const stdin = new PassThrough();
  const shown: string[] = [];
  const argvs: string[][] = [];
  const readers: LineReader[] = [];
  const deps: CliDeps = { err: () => undefined, out: () => undefined, stdin, stdinIsTTY: true, stdoutIsTTY: true, untilStopped: async () => undefined };
  const done = runChat({
    deps,
    flags,
    runTurn: async (argv, out, reader) => {
      argvs.push(argv);
      readers.push(reader);
      await turn(argv, reader, argvs.length, out);

      return 1;
    },
    storeUrl: "http://127.0.0.1:1",
    write: (text) => shown.push(text),
  });

  return { argvs, done, readers, shown, stdin };
}

describe("chat and a run the guards stopped", () => {
  it("prints the stop notice, hides the preamble and does not add (turn ended with exit 1)", async () => {
    const t = setup(async (_argv, _reader, _n, out) => {
      out(`${JSON.stringify({ event: "answer", exit: "loop", final: false, text: "Let me search again..." })}\n${JSON.stringify({ event: "run_end", exit: "loop", turns: 5 })}\n`);
    });

    t.stdin.write("go\n");
    await tick();
    await tick();
    t.stdin.write("/quit\n");
    await t.done;

    const out = t.shown.join("");

    expect(out).toContain("Stopped: the model kept repeating the same call. Send a message to steer it.");
    expect(out).not.toContain("Let me search again");
    expect(out).not.toContain("turn ended with exit");
  });

  it("an ordinary failed turn still says how it ended", async () => {
    const t = setup(async () => undefined);

    t.stdin.write("go\n");
    await tick();
    await tick();
    t.stdin.write("/quit\n");
    await t.done;
    expect(t.shown.join("")).toContain("(turn ended with exit 1)");
  });
});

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

describe("chat on a dumb terminal (plain)", () => {
  it("never draws or erases the status line, yet the normal lines and the summary still print", async () => {
    const stdin = new PassThrough();
    const shown: string[] = [];
    const deps: CliDeps = { err: () => undefined, out: () => undefined, stdin, stdinIsTTY: true, stdoutIsTTY: true, untilStopped: async () => undefined };
    const done = runChat({
      deps,
      every: () => () => undefined,
      flags: new Flags(new Map()),
      now: () => 0,
      plain: true,
      runTurn: async (_argv, out) => {
        out(`${JSON.stringify({ event: "tool_call", name: "read_file" })}\n`);
        out(`${JSON.stringify({ event: "answer", text: "done" })}\n`);

        return 0;
      },
      storeUrl: "http://127.0.0.1:1",
      write: (text) => shown.push(text),
    });

    stdin.write("hello\n");
    await tick();
    stdin.write("/quit\n");
    await done;

    const text = shown.join("");

    expect(text).not.toContain("\x1b");
    expect(text).not.toContain("thinking");
    expect(text).toContain("· read_file");
    expect(text).toContain("done");
    expect(text).toContain("(0s · 1 tool call)");
  });
});

describe("chat passes flags through to every turn", () => {
  it("--effort low is sent with every turn", async () => {
    const flags = new Flags(new Map<string, string | number | boolean | string[]>([["effort", "low"]]));
    const t = setup(async () => undefined, flags);

    t.stdin.write("hi\n");
    await tick();
    t.stdin.write("/quit\n");
    await t.done;

    expect(t.argvs.length).toBe(1);
    const argv = t.argvs[0] ?? [];

    expect(argv.includes("--effort")).toBe(true);
    expect(argv[argv.indexOf("--effort") + 1]).toBe("low");
  });
});
