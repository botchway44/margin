// `margin chat`'s choice of store: the live one by default; --own-store [DIR], --store URL and --data-dir DIR each name another; the choices never mix.
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StackOptions } from "../../src/stack.js";

const started: StackOptions[] = [];
let stopped = 0;

vi.mock("../../src/stack.js", () => ({
  startStack: async (options: StackOptions) => {
    started.push(options);

    return { dataDir: options.dataDir ?? "/tmp/x", headlessShell: true, home: "/tmp/h", pid: 1, port: 41999, stop: async () => void (stopped += 1), url: "http://127.0.0.1:41999" };
  },
}));

const { run } = await import("../helpers/run.js");

afterEach(() => {
  started.length = 0;
  stopped = 0;
});

function terminal() {
  const stdin = new PassThrough();

  stdin.write("/quit\n");

  return { stdin, stdinIsTTY: true, stdoutIsTTY: true, env: { TERM: "dumb" } };
}

describe("the four ways to name a store exclude each other", () => {
  it.each([
    [["--own-store", "--store", "http://127.0.0.1:41000"], {}],
    [["--own-store", "/tmp/a", "--data-dir", "/tmp/b"], {}],
    [["--store", "http://127.0.0.1:41000", "--data-dir", "/tmp/b"], {}],
    [["--own-store"], { MARGIN_STORE_URL: "http://127.0.0.1:41000", TERM: "dumb" }],
    [["--data-dir", "/tmp/b"], { MARGIN_STORE_URL: "http://127.0.0.1:41000", TERM: "dumb" }],
    [["--store", "http://127.0.0.1:41000"], { MARGIN_STORE_URL: "http://127.0.0.1:41000", TERM: "dumb" }],
  ])("%j with %j is a usage error and no store is started", async (flags, env) => {
    const t = terminal();
    const ran = await run(["chat", ...flags], { ...t, env: { ...t.env, ...env } });

    expect(ran.code).toBe(2);
    expect(ran.stderr).toMatch(/give one/);
    expect(started).toEqual([]);
  });
});

describe("--own-store", () => {
  it("with no folder starts the throwaway stack, and stops it", async () => {
    const ran = await run(["chat", "--own-store"], terminal());

    expect(ran.code).toBe(0);
    expect(started).toHaveLength(1);
    expect(started[0]?.dataDir).toBeUndefined();
    expect(stopped).toBe(1);
  });

  it("with a folder keeps it (dataDir and keep), and stops the stack", async () => {
    const ran = await run(["chat", "--own-store", "/tmp/kept-folder"], terminal());

    expect(ran.code).toBe(0);
    expect(started[0]).toMatchObject({ dataDir: "/tmp/kept-folder", keep: true });
    expect(stopped).toBe(1);
  });

  it("--data-dir DIR is the same, on a kept folder", async () => {
    await run(["chat", "--data-dir", "/tmp/kept-folder-2"], terminal());

    expect(started[0]).toMatchObject({ dataDir: "/tmp/kept-folder-2", keep: true });
  });
});

describe("--store", () => {
  it("a live address is refused at the start (exit 4) and no stack is started", async () => {
    const ran = await run(["chat", "--store", "http://127.0.0.1:8124"], terminal());

    expect(ran.code).toBe(4);
    expect(started).toEqual([]);
  });
});
