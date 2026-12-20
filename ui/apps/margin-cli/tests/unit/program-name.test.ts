import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runCli, type CliDeps } from "../../src/cli.js";
import { programName, type Program } from "../../src/program.js";
import { installLiveFetch } from "../helpers/live-fetch.js";

const chat = vi.hoisted(() => ({ runChat: vi.fn(async () => 0) }));
const stack = vi.hoisted(() => ({ startStack: vi.fn(async () => ({ stop: async () => undefined, url: "http://127.0.0.1:41999" })) }));

vi.mock("../../src/chat.js", async (original) => ({ ...(await original<typeof import("../../src/chat.js")>()), runChat: chat.runChat }));
vi.mock("../../src/stack.js", async (original) => ({ ...(await original<typeof import("../../src/stack.js")>()), startStack: stack.startStack }));

const { run } = await import("../helpers/run.js");

beforeEach(() => {
  chat.runChat.mockClear();
  stack.startStack.mockClear();
});

describe("the program name", () => {
  it("is margin or margin-cli by the file the process was started as; anything else counts as margin-cli", () => {
    expect(programName("/usr/local/bin/margin")).toBe("margin");
    expect(programName("/usr/local/bin/margin-cli")).toBe("margin-cli");
    expect(programName("/x/dist/bin.js")).toBe("margin-cli");
    expect(programName("/path with spaces/bin/margin")).toBe("margin");
    expect(programName("/path with spaces/dist/bin.js")).toBe("margin-cli");
    expect(programName("/x/margin.js")).toBe("margin-cli");
    expect(programName(undefined)).toBe("margin-cli");
  });
});

describe("a bare command", () => {
  it("bare margin in a terminal starts the chat, in the live store (no store of its own is started)", async () => {
    const root = mkdtempSync(join(tmpdir(), "margin-bare-"));
    const home = join(root, "home");

    mkdirSync(join(home, ".margin"), { recursive: true });
    writeFileSync(join(home, ".margin", "ui-token"), "tok-abc-123-456789\n", { mode: 0o600 });

    const live = await installLiveFetch(join(root, "chat"));

    try {
      const ran = await run([], { env: {}, home, program: "margin", stdinIsTTY: true, stdoutIsTTY: true });

      expect(ran.code).toBe(0);
      expect(stack.startStack).not.toHaveBeenCalled();
      expect(chat.runChat).toHaveBeenCalledTimes(1);
      expect(live.attempts.every((a) => a.port === "8124")).toBe(true);
    } finally {
      live.restore();
      await live.fake.store.close();
      rmSync(root, { force: true, recursive: true });
    }
  });

  it("bare margin --own-store starts a store of its own", async () => {
    const ran = await run(["chat", "--own-store"], { program: "margin", stdinIsTTY: true, stdoutIsTTY: true });

    expect(ran.code).toBe(0);
    expect(stack.startStack).toHaveBeenCalledTimes(1);
    expect(chat.runChat).toHaveBeenCalledTimes(1);
  });

  it("bare margin without a terminal prints the usage with the name margin, exits 2 and starts no chat", async () => {
    const ran = await run([], { program: "margin", stdinIsTTY: false, stdoutIsTTY: true });

    expect(ran.code).toBe(2);
    expect(ran.stderr).toBe("margin: usage: margin <chat|ask|consolidate|ingest|chats|seed|snapshot|stack> [flags]\n");
    expect(chat.runChat).not.toHaveBeenCalled();
    expect(stack.startStack).not.toHaveBeenCalled();
  });

  it("bare margin-cli is unchanged, even in a terminal: the usage, exit 2, no chat", async () => {
    for (const tty of [true, false]) {
      const ran = await run([], { program: "margin-cli", stdinIsTTY: tty, stdoutIsTTY: tty });

      expect(ran.code).toBe(2);
      expect(ran.stderr).toBe("margin-cli: usage: margin-cli <chat|ask|consolidate|ingest|chats|seed|snapshot|stack> [flags]\n");
    }

    expect((await run([])).stderr).toContain("margin-cli: usage: margin-cli <");
    expect(chat.runChat).not.toHaveBeenCalled();
  });
});

async function say(argv: string[], program?: Program): Promise<{ code: number; text: string }> {
  let text = "";
  const deps: CliDeps = { err: () => undefined, out: (t) => void (text += t), program, untilStopped: async () => undefined };

  return { code: await runCli(argv, deps), text };
}

describe("the name in the words", () => {
  it("an error says margin when started as margin, margin-cli otherwise", async () => {
    expect((await run(["frobnicate"], { program: "margin" })).stderr).toMatch(/^margin: unknown command/);
    expect((await run(["frobnicate"])).stderr).toMatch(/^margin-cli: unknown command/);
  });

  it("--help prints the usage on stdout (exit 0) and --version the version, under the name used", async () => {
    const help = await say(["--help"], "margin");

    expect(help.code).toBe(0);
    expect(help.text).toContain("margin chats");
    expect(help.text).not.toContain("margin-cli");
    expect((await say(["--help"])).text).toContain("margin-cli chats");

    const version = await say(["--version"], "margin");

    expect(version.code).toBe(0);
    expect(version.text.trim()).toMatch(/^margin \d+\.\d+\.\d+/);
  });

  it("chat without a terminal names the program", async () => {
    const { runChat } = await vi.importActual<typeof import("../../src/chat.js")>("../../src/chat.js");
    const { Flags } = await import("../../src/args.js");
    const lines: string[] = [];
    const deps = { err: () => undefined, out: () => undefined, untilStopped: async () => undefined };

    const cases: { name: string; program?: Program }[] = [{ name: "margin", program: "margin" }, { name: "margin-cli" }];

    for (const { name, program } of cases) {
      lines.length = 0;
      await runChat({ deps: { ...deps, program }, flags: new Flags(new Map()), plain: true, runTurn: async () => 0, runTurnWith: async () => 0, storeUrl: "http://127.0.0.1:41999", write: (text) => void lines.push(text) });

      expect(lines.join("")).toContain(`${name} chat needs a terminal`);
    }
  });
});

describe("the package", () => {
  it("has both bins, one dist file", () => {
    const pkg: { bin: Record<string, string> } = JSON.parse(readFileSync(resolve(import.meta.dirname, "..", "..", "package.json"), "utf8"));

    expect(pkg.bin).toEqual({ margin: "./dist/bin.js", "margin-cli": "./dist/bin.js" });
  });
});
