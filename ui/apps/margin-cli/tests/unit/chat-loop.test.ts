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
