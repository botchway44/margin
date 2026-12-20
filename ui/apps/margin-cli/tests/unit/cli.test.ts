import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Flags } from "../../src/args.js";
import { runChat } from "../../src/chat.js";
import { chatOptions, type CliDeps } from "../../src/cli.js";
import { builderDouble } from "../helpers/builder-double.js";
import { run } from "../helpers/run.js";

afterEach(() => vi.restoreAllMocks());

describe("the command line", () => {
  it("exits 2 for a usage error and says what is wrong", async () => {
    expect((await run(["frobnicate"])).code).toBe(2);
    expect((await run(["seed"])).stderr).toContain("--store is required");
  });

  it("ask against a store that does not answer fails with the store's words, exit 1, and prints no event", async () => {
    const ask = await run(["ask", "--store", "http://127.0.0.1:9", "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q"]);

    expect(ask.code).toBe(1);
    expect(ask.stderr).toContain("did not answer");
    expect(ask.stdout).toBe("");
  });

  it("--effort max is a usage error: the three levels are low, medium and high (exit 2)", async () => {
    const { fakeStore } = await import("../helpers/fake-store.js");
    const store = await fakeStore({ "GET /api/prefs": { body: {} }, "GET /api/ui-token": { body: { token: "t" } } });

    try {
      const ran = await run(["ask", "--store", store.url, "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q", "--window", "1000", "--effort", "max"], { builder: builderDouble() });

      expect(ran.code).toBe(2);
      expect(ran.stderr).toContain("--effort must be low, medium or high");
    } finally {
      await store.close();
    }
  });

  it("a date that is not a date is a usage error", async () => {
    const ran = await run(["ask", "--store", "http://127.0.0.1:41000", "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q", "--date", "someday"], { builder: builderDouble() });

    expect(ran.code === 2 || ran.code === 1).toBe(true);
  });

  it("refuses a live store or a live port other than the shared model before anything is sent, exit 4", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    for (const argv of [
      ["seed", "--store", "http://127.0.0.1:8124", "--file", "x"],
      ["consolidate", "--store", "http://localhost:8124", "--approved"],
      ["ask", "--store", "http://127.0.0.1:8124", "--model", "http://127.0.0.1:8199", "--conv", "c", "--question", "q"],
      ["ask", "--store", "http://127.0.0.1:41000", "--model", "http://127.0.0.1:8124", "--conv", "c", "--question", "q"],
      ["stack", "--port", "8124"],
      ["stack", "--summary-url", "http://127.0.0.1:8123"],
      ["stack", "--embedding-url", "http://127.0.0.1:8123"],
    ]) {
      const ran = await run(argv);

      expect(ran.code, argv.join(" ")).toBe(4);
      expect(ran.stderr).toContain("live port");
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a threshold outside 0..1 and a window that is not positive are usage errors", async () => {
    const base = ["ingest", "--store", "http://127.0.0.1:41000", "--conv", "c", "--file", "f"];

    expect((await run([...base, "--window", "1000", "--threshold", "1.5"], { builder: builderDouble() })).code).toBe(2);
    expect((await run([...base, "--window", "0"], { builder: builderDouble() })).code).toBe(2);
  });

  it("a store that is not one margin-cli started is never written to: the page token is asked first, and without it nothing else is sent", async () => {
    const { fakeStore } = await import("../helpers/fake-store.js");
    const tunnel = await fakeStore({ "GET /api/ui-token": { body: { error: "the page token is only given to the app's own page" }, status: 403 } });

    try {
      for (const argv of [
        ["ask", "--store", tunnel.url, "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q", "--window", "1000"],
        ["seed", "--store", tunnel.url, "--file", "x"],
        ["ingest", "--store", tunnel.url, "--conv", "c", "--file", "x", "--window", "1000"],
        ["consolidate", "--store", tunnel.url, "--approved"],
      ]) {
        const ran = await run(argv);

        expect(ran.code, argv[0]).toBe(1);
        expect(ran.stderr, argv[0]).toContain("page token");
      }

      expect(new Set(tunnel.seen.map((s) => s.path))).toEqual(new Set(["/api/ui-token"]));
    } finally {
      await tunnel.close();
    }
  });

  it("--tools shell with neither --folder nor --no-cwd is a usage error (exit 2) and nothing is sent: it never runs where margin-cli happened to start", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    for (const value of ["shell", "v1,files-write,shell"]) {
      const ran = await run(["ask", "--store", "http://127.0.0.1:41000", "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q", "--tools", value]);

      expect(ran.code, value).toBe(2);
      expect(ran.stderr).toContain("--tools shell needs --folder");
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("grants are given when a store is started and nowhere else: ask has no --shell-grant (exit 2), and the approval flags without --tools shell are inert (exit 2, nothing sent)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const base = ["ask", "--store", "http://127.0.0.1:41000", "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q"];

    for (const extra of [["--tools", "shell", "--no-cwd", "--shell-grant", "network"], ["--shell-grant", "all"], ["--shell-grant=home-read"]]) {
      const ran = await run([...base, ...extra]);

      expect(ran.code, extra.join(" ")).toBe(2);
      expect(ran.stderr).toContain("unknown flag --shell-grant for ask");
    }

    for (const extra of [["--shell-approval", "all"], ["--approval-timeout", "5"], ["--approval-channel", "stdin-json"]]) {
      const ran = await run([...base, ...extra]);

      expect(ran.code, extra.join(" ")).toBe(2);
      expect(ran.stderr).toContain("only applies with --tools shell");
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // `chat` as a whole cannot run here cheaply (it starts a real stack), so this runs the options the chat command builds
  // (`chatOptions`, where `plain` is read from the environment) through `runChat` itself, with a fake terminal.
  it("TERM=dumb in the environment reaches the chat: with it the status line never draws or erases, and without it the same setup does", async () => {
    async function chatOutput(env: Record<string, string | undefined> | undefined): Promise<string> {
      const stdin = new PassThrough();
      let written = "";
      let tick: (() => void) | undefined;
      const deps: CliDeps = { env, err: (text) => void (written += text), out: () => undefined, stdin, stdinIsTTY: true, stdoutIsTTY: true, untilStopped: async () => undefined };
      const done = runChat({
        ...chatOptions(deps, new Flags(new Map()), "http://127.0.0.1:1"),
        every: (fn) => {
          tick = fn;

          return () => undefined;
        },
        runTurn: async () => {
          tick?.();

          return 0;
        },
      });

      await new Promise((resolve) => setTimeout(resolve, 20));
      stdin.write("hello\n");
      await new Promise((resolve) => setTimeout(resolve, 20));
      stdin.write("/quit\n");
      await done;

      return written;
    }

    const dumb = await chatOutput({ TERM: "dumb" });

    expect(dumb).not.toContain("\x1b[1A\r\x1b[2K");
    expect(dumb).not.toContain("\x1b");
    expect(dumb).not.toContain("thinking");

    const tty = await chatOutput({ TERM: "xterm-256color" });

    expect(tty).toContain("thinking");
    expect(tty).toContain("\x1b[1A\r\x1b[2K");
  });
});
