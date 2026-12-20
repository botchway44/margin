import { describe, expect, it } from "vitest";
import { runSlash } from "../../src/tui/slash.js";
import { wantsTui } from "../../src/tui-gate.js";
import { copyToClipboard, type RunProgram } from "../../src/tui/clipboard.js";
import { flagsOf } from "../helpers/tui-fake.js";

const info = { approval: "ask", conv: "chat-1", folder: "/w", model: "http://127.0.0.1:8123", tools: "v1,shell", turns: 2 };

describe("slash commands", () => {
  it("quit, new, clear and copy are actions", () => {
    expect(runSlash("/quit", info, null)).toEqual({ kind: "quit" });
    expect(runSlash("/exit", info, null)).toEqual({ kind: "quit" });
    expect(runSlash("/new", info, null)).toEqual({ kind: "new" });
    expect(runSlash("/clear", info, null)).toEqual({ kind: "clear" });
    expect(runSlash("/copy", info, null)).toEqual({ kind: "copy" });
  });

  it("help lists every command; /model and /folder only read", () => {
    const help = runSlash("/help", info, null);

    expect(help.kind === "notice" && ["/help", "/new", "/folder", "/quit", "/model", "/clear", "/copy"].every((c) => help.text.includes(c))).toBe(true);
    expect(runSlash("/model", info, "Muse 30B")).toEqual({ kind: "notice", text: "model: Muse 30B · http://127.0.0.1:8123" });
    expect(runSlash("/model", info, null)).toEqual({ kind: "notice", text: "model: http://127.0.0.1:8123" });
    expect(runSlash("/folder", info, null)).toEqual({ kind: "notice", text: "folder: /w · tools: v1,shell · approvals: ask" });
  });

  it("a one-word unknown command is answered; messages and paths are sent to the model", () => {
    expect(runSlash("/nope", info, null)).toMatchObject({ kind: "notice" });
    expect(runSlash("/etc/hosts", info, null)).toEqual({ kind: "send" });
    expect(runSlash("/tmp is full", info, null)).toEqual({ kind: "send" });
    expect(runSlash("hello", info, null)).toEqual({ kind: "send" });
  });
});

describe("clipboard", () => {
  it("uses pbcopy on macOS, and wl-copy then xclip elsewhere", () => {
    const calls: string[] = [];
    const run: RunProgram = (command, _args, input) => {
      calls.push(`${command}:${input}`);

      return command === "xclip" ? "ok" : "missing";
    };

    expect(copyToClipboard("hi", "linux", run)).toEqual({ ok: true, tool: "xclip" });
    expect(calls).toEqual(["wl-copy:hi", "xclip:hi"]);
    expect(copyToClipboard("hi", "darwin", () => "ok")).toEqual({ ok: true, tool: "pbcopy" });
  });

  it("says so when no program exists", () => {
    expect(copyToClipboard("hi", "linux", () => "missing")).toEqual({ ok: false });
  });
});

describe("when the interactive screen is used", () => {
  const base = { env: { TERM: "xterm-256color" }, flags: flagsOf(), stdinIsTTY: true, stdoutIsTTY: true };

  it("needs a terminal on stdin and stdout", () => {
    expect(wantsTui(base)).toBe(true);
    expect(wantsTui({ ...base, stdinIsTTY: false })).toBe(false);
    expect(wantsTui({ ...base, stdoutIsTTY: false })).toBe(false);
  });

  it("--plain, NO_COLOR and TERM=dumb keep the plain loop; an empty NO_COLOR does not", () => {
    expect(wantsTui({ ...base, flags: flagsOf({ plain: true }) })).toBe(false);
    expect(wantsTui({ ...base, env: { NO_COLOR: "1", TERM: "xterm" } })).toBe(false);
    expect(wantsTui({ ...base, env: { NO_COLOR: "", TERM: "xterm" } })).toBe(true);
    expect(wantsTui({ ...base, env: { TERM: "dumb" } })).toBe(false);
  });
});

describe("chat --json", () => {
  it("is not a flag (it never produced JSON): a usage error", async () => {
    const { runCli } = await import("../../src/cli.js");
    const errs: string[] = [];
    const code = await runCli(["chat", "--json"], { err: (t) => void errs.push(t), out: () => undefined, untilStopped: async () => undefined });

    expect(code).toBe(2);
    expect(errs.join("")).toMatch(/json/);
  });
});
