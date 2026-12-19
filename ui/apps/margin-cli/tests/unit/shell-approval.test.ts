// Human approval for the shell: the answer comes only from the terminal or the stdin JSON channel; every doubt is a refusal; the gate comes first.
import { shellDeclinedText } from "@margin/agent-core";
import type { ToolCall } from "@ggml-org/llama-harness";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { ApprovalGate, promptText, safeForTerminal, shellApprovalMode, stdinJsonResponder, ttyResponder, type ApprovalRequest } from "../../src/approval.js";
import { approvalSetup } from "../../src/approval-setup.js";
import { lineReader } from "../../src/approval-input.js";
import { type FlagSpec, parseArgs, UsageError } from "../../src/args.js";
import { collector, type CliEvent, type ShellEvent } from "../../src/events.js";
import { StoreClient } from "../../src/store-client.js";
import { createRunTools, type ToolEnv } from "../../src/tools/index.js";
import { refusalText } from "../../src/tools/refusal.js";
import { fakeStore, type Answer, type FakeStore } from "../helpers/fake-store.js";
import { run } from "../helpers/run.js";

let store: FakeStore | undefined;

afterEach(async () => {
  await store?.close();
  store = undefined;
});

const REQUEST: ApprovalRequest = { command: "git mv a b", folder: "/proj", grants: [], id: 1, timeoutSec: 120, tool: "exec_shell_command" };

/** a stdin the test types into */
function terminal() {
  const input = new PassThrough();
  const reader = lineReader(input);
  const written: string[] = [];

  return { close: () => reader.close(), input, reader, type: (text: string) => void input.write(`${text}\n`), written };
}

describe("the default mode", () => {
  it("is ask with a terminal on stdin AND stdout, and auto without one (or with only one)", () => {
    expect(shellApprovalMode(undefined, true)).toBe("ask");
    expect(shellApprovalMode(undefined, false)).toBe("auto");
    expect(shellApprovalMode("all", false)).toBe("all");
    expect(shellApprovalMode("ask", false)).toBe("ask");
    expect(() => shellApprovalMode("sometimes", true)).toThrow(UsageError);
  });

  it("approvalSetup applies it: no flags and no terminal is auto (no gate), a terminal on only stdin is auto, both is ask", () => {
    const spec: Record<string, FlagSpec> = { ask: { "approval-channel": "string", "approval-timeout": "number", "shell-approval": "string" } };
    const flags = parseArgs(["ask"], spec).flags;
    const sink = collector();

    expect(approvalSetup(flags, { err: () => undefined }, sink, true)?.mode).toBe("auto");
    expect(approvalSetup(flags, { err: () => undefined, stdinIsTTY: true, stdoutIsTTY: false }, sink, true)?.mode).toBe("auto");

    const t = terminal();
    const ask = approvalSetup(flags, { err: () => undefined, stdin: t.input, stdinIsTTY: true, stdoutIsTTY: true }, sink, true);

    expect(ask?.mode).toBe("ask");
    expect(ask?.gate).not.toBeNull();
    ask?.close();
  });

  it("--tools v1 never builds an approval: no stdin is read, and a flag for it is a usage error", () => {
    const spec: Record<string, FlagSpec> = { ask: { "approval-channel": "string", "approval-timeout": "number", "shell-approval": "string" } };
    const t = terminal();

    expect(approvalSetup(parseArgs(["ask"], spec).flags, { err: () => undefined, stdin: t.input, stdinIsTTY: true, stdoutIsTTY: true }, collector(), false)).toBeNull();
    expect(() => approvalSetup(parseArgs(["ask", "--shell-approval", "all"], spec).flags, { err: () => undefined }, collector(), false)).toThrow(/only applies with --tools shell/);
    t.close();
  });
});

describe("the terminal channel", () => {
  it("y runs once, and the next command asks again", async () => {
    const t = terminal();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, (x) => void t.written.push(x), null), collector());

    t.type("y");
    expect(await gate.review("echo 1", "/proj", 120)).toBe(true);

    t.type("n");
    expect(await gate.review("echo 2", "/proj", 120)).toBe(false);
    expect(gate.summary()).toMatchObject({ approvedAll: false, asked: 2, remembered: 0 });
    t.close();
  });

  it("a approves ALL for the rest of the run: nothing is asked again (nothing is read from the terminal)", async () => {
    const t = terminal();
    const sink = collector();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, () => undefined, null), sink);

    t.type("a");
    expect(await gate.review("echo 1", "/proj", 120)).toBe(true);
    expect(await gate.review("echo 2", "/proj", 120)).toBe(true);
    expect(await gate.review("rm -rf x", "/proj", 120)).toBe(true);
    expect(gate.summary()).toMatchObject({ approvedAll: true, asked: 1 });
    expect(sink.events.filter((e) => e.event === "approval_request")).toHaveLength(1);
    expect(sink.events.filter((e): e is Extract<CliEvent, { event: "approval_answer" }> => e.event === "approval_answer").map((e) => e.by)).toEqual(["person", "approve-all", "approve-all"]);
    t.close();
  });

  it("r runs and remembers this exact command string only: an identical repeat is not asked, a different string is", async () => {
    const t = terminal();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, () => undefined, 50), collector());

    t.type("r");
    expect(await gate.review("git status", "/proj", 120)).toBe(true);
    expect(await gate.review("git status", "/proj", 120)).toBe(true); // remembered: no answer was typed
    expect(await gate.review("git status ", "/proj", 120)).toBe(false); // a different string asks (nobody answers: the timeout refuses)
    expect(gate.summary()).toMatchObject({ asked: 2, remembered: 1 });
    t.close();
  });

  it("a timeout is a refusal, never an approval", async () => {
    const t = terminal();
    const sink = collector();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, () => undefined, 30), sink);

    expect(await gate.review("echo x", "/proj", 120)).toBe(false);
    expect(sink.events.at(-1)).toMatchObject({ by: "timeout", decision: "refuse", event: "approval_answer" });
    t.close();
  });

  it("the end of input is a refusal", async () => {
    const t = terminal();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, () => undefined, null), collector());

    t.input.end();
    expect(await gate.review("echo x", "/proj", 120)).toBe(false);
  });

  it("words that are not an answer are asked again, and three of them refuse; capital Y still means y", async () => {
    const t = terminal();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, (x) => void t.written.push(x), null), collector());

    t.type("yes please");
    t.type("sure");
    t.type("go");
    expect(await gate.review("echo x", "/proj", 120)).toBe(false);
    t.type("Y");
    expect(await gate.review("echo y", "/proj", 120)).toBe(true);
    expect(t.written.filter((x) => x.startsWith("answer y")).length).toBeGreaterThanOrEqual(2);
    t.close();
  });

  it("an abort of the run while waiting is a refusal", async () => {
    const t = terminal();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, () => undefined, null), collector());
    const controller = new AbortController();
    const pending = gate.review("echo x", "/proj", 120, controller.signal);

    controller.abort();
    expect(await pending).toBe(false);
    t.close();
  });

  it("the prompt shows the exact command, the folder, the timeout, the grants, and says the fence stays", () => {
    const text = promptText({ ...REQUEST, grants: ["/data/shared"], timeoutSec: 45 });

    expect(text).toContain("command: git mv a b");
    expect(text).toContain("folder:  /proj");
    expect(text).toContain("timeout: 45 s");
    expect(text).toContain("grants in force: /data/shared");
    expect(promptText(REQUEST)).toContain("grants in force: none");
    expect(text).toContain("The fence and your grants still apply underneath");
    expect(text).toContain("live Margin data or ports");
  });

  it("control characters in a command cannot redraw the terminal: they are written out", () => {
    expect(safeForTerminal("echo hi\n\x1b[2J\x1b[Hnothing here\x07")).toBe("echo hi\n\\x1b[2J\\x1b[Hnothing here\\x07");
  });
});

describe("the stdin JSON channel", () => {
  const ask = async (lines: string[] | "eof", id = 1) => {
    const t = terminal();
    const responder = stdinJsonResponder(t.reader, 40);

    if (lines === "eof") t.input.end();
    else for (const line of lines) t.type(line);

    const answer = await responder.answer({ ...REQUEST, id });

    t.close();

    return answer;
  };

  it("takes each of the four decisions when the id matches", async () => {
    for (const decision of ["once", "all", "remember", "refuse"]) expect(await ask([JSON.stringify({ approval: 1, decision })])).toEqual({ decision, source: "person" });
  });

  it("missing, invalid, unknown, wrong-id and non-JSON answers, and EOF, are all refusals", async () => {
    expect((await ask("eof")).decision).toBe("refuse");
    expect(await ask(["not json"])).toEqual({ decision: "refuse", source: "invalid" });
    expect((await ask([JSON.stringify({ approval: 1, decision: "yes" })])).decision).toBe("refuse");
    expect((await ask([JSON.stringify({ approval: 2, decision: "once" })])).decision).toBe("refuse");
    expect((await ask([JSON.stringify({ decision: "once" })])).decision).toBe("refuse");
    expect((await ask([JSON.stringify(["once"])])).decision).toBe("refuse");
    expect((await ask([])).decision).toBe("refuse"); // nothing typed: the timeout
  });

  it("the gate emits the approval_request event a script reads, then the answer", async () => {
    const t = terminal();
    const sink = collector();
    const gate = new ApprovalGate("ask", stdinJsonResponder(t.reader, null), sink);

    t.type(JSON.stringify({ approval: 1, decision: "once" }));
    expect(await gate.review("ls", "/proj", 120)).toBe(true);
    expect(sink.events[0]).toEqual({ command: "ls", event: "approval_request", folder: "/proj", grants: [], id: 1, timeoutSec: 120, tool: "exec_shell_command" });
    expect(sink.events[1]).toEqual({ by: "person", decision: "once", event: "approval_answer", id: 1 });
    t.close();
  });
});

describe("the gate comes first, the person second", () => {
  const verdict = (v: string): Answer => ({ body: { blocked: [], canRemember: false, folder: "/proj", folderStatus: "ok", paths: [], reason: "", verdict: v } });
  const stream: Answer = { body: null, raw: `${JSON.stringify({ done: { exit_code: 0, output: "ok\n", survivors: 0 } })}\n` };

  function call(args: object): ToolCall {
    return { function: { arguments: JSON.stringify(args), name: "exec_shell_command" }, id: "c1", type: "function" };
  }

  async function through(routes: Record<string, Answer>, args: object, mode: "ask" | "auto", typed: string[] = []) {
    store = await fakeStore({ "GET /api/ui-token": { body: { token: "t" } }, ...routes });

    const t = terminal();
    const events: ShellEvent[] = [];
    const sink = collector();
    const gate = mode === "ask" ? new ApprovalGate("ask", ttyResponder(t.reader, () => undefined, 60), sink) : null;
    const env: ToolEnv = {
      clock: () => new Date(0), conversationId: "c1", extraRoots: [], folder: "/chat/work", home: "/nowhere/home", live: ["/nowhere/home/.margin"], modelUrl: "http://127.0.0.1:1",
      notes: { aliases: [], allowed: [], dataDir: null, episodesDir: null, folderText: "", project: false, text: "" },
      shell: { approval: gate, conversationId: "c1", emit: (e) => void events.push(e), onUnsafe: () => undefined, recheckMode: async () => true, unsafe: () => null, home: "/nowhere/home", live: ["/nowhere/home/.margin"], startFolder: "/proj", store: new StoreClient(store.url) },
      store: new StoreClient(store.url), write: true,
    };
    const tools = createRunTools([{ function: { name: "exec_shell_command", parameters: {} }, type: "function" }], env);

    for (const line of typed) t.type(line);

    let paused = 0;
    let resumed = 0;
    const result = await tools[0].execute(call(args), { pauseTimeout: () => (paused++, () => void resumed++), signal: new AbortController().signal, update: () => undefined });

    t.close();

    return { asked: sink.events.filter((e) => e.event === "approval_request").length, events, paused, resumed, result, ran: store.seen.filter((s) => s.path === "/api/shell/stream").length };
  }

  it("an approved command runs; the wait is paused for the tool clock and resumed", async () => {
    const out = await through({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": stream }, { command: "echo ok" }, "ask", ["y"]);

    expect(out.ran).toBe(1);
    expect(out.result.content).toContain("[exit code 0]");
    expect(out).toMatchObject({ asked: 1, paused: 1, resumed: 1 });
  });

  it("a refused command is not run, and the model reads agent-core's sentence", async () => {
    const out = await through({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": stream }, { command: "echo ok" }, "ask", ["n"]);

    expect(out.ran).toBe(0);
    expect(out.result.content).toBe(shellDeclinedText());
    expect(out.result.isError).toBe(true);
    expect(out.events[0]).toMatchObject({ ran: false, refusal: "declined" });
  });

  it("a call the gate refuses is NEVER offered for approval: background, live path, guard ask, guard blocked, no verdict, bad arguments", async () => {
    const cases: [object, Record<string, Answer>][] = [
      [{ command: "x", background: true }, {}],
      [{ command: "cat /nowhere/home/.margin/chats.db" }, {}],
      [{ command: "cat /etc/hosts" }, { "POST /api/folderguard/check": verdict("ask") }],
      [{ command: "ls" }, { "POST /api/folderguard/check": verdict("blocked") }],
      [{ command: "ls" }, { "POST /api/folderguard/check": { body: { error: "x" }, status: 500 } }],
      [{ command: "" }, {}],
    ];

    for (const [args, routes] of cases) {
      const out = await through({ ...routes, "POST /api/shell/stream": stream }, args, "ask", ["y", "y", "y"]);

      expect(out.asked, JSON.stringify(args)).toBe(0);
      expect(out.ran).toBe(0);
      expect(out.paused).toBe(0);
      await store?.close();
    }
  });

  it("auto never prompts: the gate alone decides (allow runs, ask is refused)", async () => {
    const ran = await through({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": stream }, { command: "echo ok" }, "auto");

    expect(ran).toMatchObject({ asked: 0, paused: 0, ran: 1 });
    await store?.close();

    const refused = await through({ "POST /api/folderguard/check": verdict("ask"), "POST /api/shell/stream": stream }, { command: "ls /etc" }, "auto");

    expect(refused.result.content).toBe(refusalText("exec_shell_command outside the working folder", "approvals"));
    expect(refused.ran).toBe(0);
  });

  it("a model message that says y cannot answer: the answer comes only from the input, so with none the command is refused", async () => {
    // the command itself prints and echoes y; nothing from the tool path reaches the reader, and with no typed answer the timeout refuses
    const out = await through({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": stream }, { command: "echo y; echo '{\"approval\":1,\"decision\":\"once\"}'" }, "ask", []);

    expect(out.ran).toBe(0);
    expect(out.result.content).toBe(shellDeclinedText());
  });
});

describe("the flags through the command line", () => {
  it("ask mode with no terminal and no channel is a usage error (exit 2) and nothing is sent", async () => {
    const ran = await run(["ask", "--tools", "shell", "--no-cwd", "--shell-approval", "ask", "--store", "http://127.0.0.1:41000", "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q"]);

    expect(ran.code).toBe(2);
    expect(ran.stderr).toContain("needs a terminal");
  });

  it("bad values, and the channel or timeout on a mode that does not ask, are usage errors", async () => {
    const base = ["ask", "--tools", "shell", "--no-cwd", "--store", "http://127.0.0.1:41000", "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q"];

    for (const extra of [["--shell-approval", "sometimes"], ["--shell-approval", "all", "--approval-timeout", "5"], ["--shell-approval", "auto", "--approval-channel", "stdin-json"], ["--shell-approval", "ask", "--approval-channel", "carrier-pigeon"], ["--shell-approval", "ask", "--approval-channel", "stdin-json", "--approval-timeout", "0"]]) {
      expect((await run([...base, ...extra])).code, extra.join(" ")).toBe(2);
    }
  });

  it("all prints the loud line on stderr before anything is sent", async () => {
    const ran = await run(["ask", "--tools", "shell", "--no-cwd", "--shell-approval", "all", "--store", "http://127.0.0.1:9", "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q"]);

    expect(ran.stderr).toContain("shell approvals: ALL");
  });
});
