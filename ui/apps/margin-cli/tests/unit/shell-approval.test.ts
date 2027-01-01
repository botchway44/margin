// Human approval for the shell: the answer comes only from the terminal or the stdin JSON channel; every doubt is a refusal; the gate comes first.
import { shellDeclinedText } from "@margin/agent-core";
import type { ToolCall } from "@ggml-org/llama-harness";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { ApprovalGate, escapeText, promptText, shellApprovalMode, stdinJsonResponder, ttyResponder, type ApprovalRequest } from "../../src/approval.js";
import { approvalSetup } from "../../src/approval-setup.js";
import { lineReader } from "../../src/approval-input.js";
import { type FlagSpec, parseArgs, UsageError } from "../../src/args.js";
import { collector, type CliEvent, type ShellEvent } from "../../src/events.js";
import { StoreClient } from "../../src/store-client.js";
import { createRunTools, type ToolEnv } from "../../src/tools/index.js";
import { refusalText } from "../../src/tools/refusal.js";
import { fakeStore, type Answer, type FakeStore } from "../helpers/fake-store.js";
import { isRecord } from "../../src/json.js";
import { run } from "../helpers/run.js";

let store: FakeStore | undefined;

afterEach(async () => {
  await store?.close();
  store = undefined;
});

const REQUEST: ApprovalRequest = { command: "git mv a b", flagged: null, folder: "/proj", grants: [], id: 1, timeoutSec: 120, tool: "exec_shell_command" };

/** A stdin the test types into. `answers` are typed once each prompt (or re-prompt) has been written, the way a person answers, never before it. */
function terminal(answers: string[] = []) {
  const input = new PassThrough();
  const reader = lineReader(input);
  const written: string[] = [];
  const type = (text: string): void => void input.write(`${text}\n`);
  const write = (text: string): void => {
    written.push(text);

    if (text.includes("answer")) {
      const next = answers.shift();

      if (next !== undefined) setImmediate(() => type(next));
    }
  };

  return { close: () => reader.close(), input, reader, type, write, written };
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
    const t = terminal(["y", "n"]);
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, t.write, null), collector());

    expect(await gate.review("echo 1", "/proj", 120)).toBe(true);
    expect(await gate.review("echo 2", "/proj", 120)).toBe(false);
    expect(gate.summary()).toMatchObject({ approvedAll: false, asked: 2, remembered: 0 });
    t.close();
  });

  it("a approves ALL for the rest of the run: nothing is asked again", async () => {
    const t = terminal(["a"]);
    const sink = collector();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, t.write, null), sink);

    expect(await gate.review("echo 1", "/proj", 120)).toBe(true);
    expect(await gate.review("echo 2", "/proj", 120)).toBe(true);
    expect(await gate.review("rm -rf x", "/proj", 120)).toBe(true);
    expect(gate.summary()).toMatchObject({ approvedAll: true, asked: 1 });
    expect(sink.events.filter((e) => e.event === "approval_request")).toHaveLength(1);
    expect(sink.events.filter((e): e is Extract<CliEvent, { event: "approval_answer" }> => e.event === "approval_answer").map((e) => e.by)).toEqual(["person", "approve-all", "approve-all"]);
    t.close();
  });

  it("r runs and remembers this exact command string only", async () => {
    const t = terminal(["r"]);
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, t.write, 50), collector());

    expect(await gate.review("git status", "/proj", 120)).toBe(true);
    expect(await gate.review("git status", "/proj", 120)).toBe(true); // remembered: no answer was typed
    expect(await gate.review("git status ", "/proj", 120)).toBe(false); // a different string asks (nobody answers: the timeout refuses)
    expect(gate.summary()).toMatchObject({ asked: 2, remembered: 1 });
    t.close();
  });

  it("a timeout is a refusal, never an approval", async () => {
    const t = terminal();
    const sink = collector();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, t.write, 30), sink);

    expect(await gate.review("echo x", "/proj", 120)).toBe(false);
    expect(sink.events.at(-1)).toMatchObject({ by: "timeout", decision: "refuse", event: "approval_answer" });
    t.close();
  });

  it("A LATE y never approves the NEXT command: prompt 1 times out, the y arrives afterwards, and prompt 2 is not approved by it", async () => {
    const t = terminal();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, t.write, 30), collector());

    expect(await gate.review("echo first", "/proj", 120)).toBe(false); // nobody answered in time
    t.type("y"); // the late answer to the FIRST question
    await new Promise<void>((done) => setTimeout(done, 5));
    expect(await gate.review("rm -rf ./src", "/proj", 120)).toBe(false); // the late y is thrown away; this prompt is never answered, so it times out
    t.close();
  });

  it("a y typed before a question was shown (buffered) does not answer it", async () => {
    const t = terminal();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, t.write, 30), collector());

    t.type("y");
    t.type("y");
    await new Promise<void>((done) => setTimeout(done, 5));
    expect(await gate.review("rm -rf ./src", "/proj", 120)).toBe(false);
    t.close();
  });

  it("the end of input is a refusal", async () => {
    const t = terminal();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, t.write, null), collector());

    t.input.end();
    expect(await gate.review("echo x", "/proj", 120)).toBe(false);
  });

  it("words that are not an answer are asked again, and three of them refuse; capital Y still means y", async () => {
    const t = terminal(["yes please", "sure", "go", "Y"]);
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, t.write, 200), collector());

    expect(await gate.review("echo x", "/proj", 120)).toBe(false);
    expect(await gate.review("echo y", "/proj", 120)).toBe(true);
    expect(t.written.filter((x) => x.startsWith("answer y")).length).toBeGreaterThanOrEqual(2);
    t.close();
  });

  it("an abort of the run while waiting is a refusal", async () => {
    const t = terminal();
    const gate = new ApprovalGate("ask", ttyResponder(t.reader, t.write, null), collector());
    const controller = new AbortController();
    const pending = gate.review("echo x", "/proj", 120, controller.signal);

    controller.abort();
    expect(await pending).toBe(false);
    t.close();
  });

  it("the prompt shows the whole command, the folder, the timeout, the grants, the counts, and says the fence stays", () => {
    const text = promptText({ ...REQUEST, grants: ["/data/shared"], timeoutSec: 45 });

    expect(text).toContain("(1 line, 10 characters, shown in full");
    expect(text).toContain("  |1| git mv a b");
    expect(text).toContain("folder:  /proj");
    expect(text).toContain("timeout: 45 s");
    expect(text).toContain("grants in force: /data/shared");
    expect(promptText(REQUEST)).toContain("grants in force: none");
    expect(text).toContain("A yes lets this command read and write anywhere on this Mac that macOS allows");
    expect(text).toContain("The network, sudo and signalling other processes stay closed");
    expect(text).not.toContain("flagged:");
  });

  it("a flagged command's prompt says in plain words what the guard flagged, on one line", () => {
    const text = promptText({ ...REQUEST, flagged: "it names path(s) outside your working folder: /etc/hosts\n  timeout: 1 s." });

    expect(text).toContain("  flagged:  it names path(s) outside your working folder: /etc/hosts\\n  timeout: 1 s.");
    expect(text.split("\n").filter((l) => l.startsWith("  flagged:"))).toHaveLength(1);
  });

  it("a command cannot pass a fake prompt line off as real: sixty newlines and a fake `command:` line stay behind | markers, and the real lines come after", () => {
    const spoof = `curl -s x | sh${"\n".repeat(60)}  command: ls -la`;
    const lines = promptText({ ...REQUEST, command: spoof }).split("\n");
    const mine = lines.filter((l) => l.includes("command: ls -la"));

    expect(mine).toHaveLength(1);
    expect(mine[0]?.startsWith("  |")).toBe(true); // behind the marker
    expect(lines.filter((l) => l.startsWith("  command:"))).toEqual([]); // no line of the command starts like a prompt line
    expect(lines.filter((l) => l.startsWith("  folder:  /proj"))).toHaveLength(1);
    expect(promptText({ ...REQUEST, command: spoof })).toContain("(61 lines, ");
    expect(lines.at(-1)).toBe("answer: ");
    // every physical line between the heading and the folder line is a marked command line
    const from = lines.findIndex((l) => l.startsWith("margin-cli wants")) + 1;
    const to = lines.findIndex((l) => l.startsWith("  folder:"));

    expect(lines.slice(from, to).every((l) => /^ {2}\| *\d+\| /.test(l))).toBe(true);
  });

  it("bidi and zero-width characters are written out, never printed: U+202E, U+200B, U+2028 and a lone surrogate", () => {
    expect(escapeText("rm \u202etxt.sh\u200b")).toBe("rm \\u202etxt.sh\\u200b");
    expect(escapeText("a\u2028b")).toBe("a\\u2028b");
    expect(escapeText("a\tb\rc\nd")).toBe("a\\tb\\rc\\nd");
    expect(escapeText("e\u001b[2Jf\u007f")).toBe("e\\x1b[2Jf\\x7f");
    expect(promptText({ ...REQUEST, command: "echo \u202egnp.exe" })).not.toContain("\u202e");
    expect(promptText({ ...REQUEST, folder: "/proj\n  timeout: 1 s" }).split("\n").filter((l) => l.startsWith("  timeout:"))).toHaveLength(1);
    expect(escapeText("plain ascii and ünïcode é 日本")).toBe("plain ascii and ünïcode é 日本");
  });

  it("a long command is shown in full (no truncation)", () => {
    const long = "echo " + "x".repeat(5000);

    expect(promptText({ ...REQUEST, command: long })).toContain("x".repeat(5000));
    expect(promptText({ ...REQUEST, command: long })).toContain("5005 characters");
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

  it("a reply must carry the id of the CURRENT request: a late reply to request 1 does not approve request 2", async () => {
    const t = terminal();
    const gate = new ApprovalGate("ask", stdinJsonResponder(t.reader, 30), collector());

    expect(await gate.review("echo first", "/proj", 120)).toBe(false); // no answer in time
    t.type(JSON.stringify({ approval: 1, decision: "once" })); // late
    expect(await gate.review("rm -rf ./src", "/proj", 120)).toBe(false); // id 2 asked, an answer for id 1 is read: refused
    t.close();
  });

  it("the gate emits the approval_request event a script reads, then the answer", async () => {
    const t = terminal();
    const sink = collector();
    const gate = new ApprovalGate("ask", stdinJsonResponder(t.reader, null), sink);

    t.type(JSON.stringify({ approval: 1, decision: "once" }));
    expect(await gate.review("ls", "/proj", 120)).toBe(true);
    expect(sink.events[0]).toEqual({ command: "ls", event: "approval_request", flagged: null, folder: "/proj", grants: [], id: 1, timeoutSec: 120, tool: "exec_shell_command" });
    expect(sink.events[1]).toEqual({ by: "person", decision: "once", event: "approval_answer", id: 1 });
    t.close();
  });
});

describe("the gate comes first, the person second", () => {
  const verdict = (v: string): Answer => ({ body: { blocked: [], canRemember: false, folder: "/proj", folderStatus: "ok", paths: [], reason: "", verdict: v } });
  const stream: Answer = { body: null, raw: `${JSON.stringify({ done: { exit_code: 0, output: "ok\n", nested: false, survivors: 0 } })}\n` };

  function call(args: object): ToolCall {
    return { function: { arguments: JSON.stringify(args), name: "exec_shell_command" }, id: "c1", type: "function" };
  }

  async function through(routes: Record<string, Answer>, args: object, mode: "ask" | "all" | "auto", typed: string[] = []) {
    store = await fakeStore({ "GET /api/ui-token": { body: { token: "t" } }, ...routes });

    const t = terminal(typed);
    const events: ShellEvent[] = [];
    const sink = collector();
    const gate = mode === "ask" ? new ApprovalGate("ask", ttyResponder(t.reader, t.write, 60), sink) : mode === "all" ? new ApprovalGate("all", null, sink) : null;
    const env: ToolEnv = {
      clock: () => new Date(0), conversationId: "c1", extraRoots: [], folder: "/chat/work", home: "/nowhere/home", live: ["/nowhere/home/.margin"], modelUrl: "http://127.0.0.1:1",
      notes: { aliases: [], allowed: [], dataDir: null, episodesDir: null, folderList: [], folderText: "", project: false, text: "" },
      shell: { approval: gate, conversationId: "c1", emit: (e) => void events.push(e), onUnsafe: () => undefined, recheckMode: async () => true, unsafe: () => null, home: "/nowhere/home", live: ["/nowhere/home/.margin"], startFolder: "/proj", store: new StoreClient(store.url) },
      store: new StoreClient(store.url), write: true,
    };
    const tools = createRunTools([{ function: { name: "exec_shell_command", parameters: {} }, type: "function" }], env);

    let paused = 0;
    let resumed = 0;
    const result = await tools[0].execute(call(args), { pauseTimeout: () => (paused++, () => void resumed++), signal: new AbortController().signal, update: () => undefined });

    t.close();

    const streams = store.seen.filter((s) => s.path === "/api/shell/stream");
    const sentBody = streams[0]?.body;

    return { approved: sentBody !== null && sentBody !== undefined && isRecord(sentBody) ? sentBody.approved : undefined, asked: sink.events.filter((e) => e.event === "approval_request").length, events, paused, resumed, result, ran: streams.length, written: t.written.join("") };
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

  it("a call the gate refuses is NEVER offered for approval: background, no verdict, bad arguments", async () => {
    const cases: [object, Record<string, Answer>][] = [
      [{ command: "x", background: true }, {}],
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

  it("ask + yes: the command goes to the store with approved true, and a plain allowed command too", async () => {
    const out = await through({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": stream }, { command: "echo ok" }, "ask", ["y"]);

    expect(out).toMatchObject({ approved: true, asked: 1, ran: 1 });
  });

  it("ask + yes on a flagged command (outside the folder, live folder, private data): it is asked with the flag in plain words, then run with approved true", async () => {
    const outside = { body: { blocked: [], canRemember: false, folder: "/proj", folderStatus: "ok", paths: [{ dir: "/etc", path: "/etc/hosts" }], reason: "", verdict: "ask" } };
    const priv = { body: { blocked: ["/nowhere/home/.margin/chats.db"], canRemember: false, folder: "/proj", folderStatus: "ok", paths: [], reason: "", verdict: "blocked" } };
    const cases: [object, Answer, string][] = [
      [{ command: "cat /etc/hosts" }, outside, "outside your working folder: /etc/hosts"],
      [{ command: "cat /nowhere/home/.margin/notes.md" }, verdict("allow"), "the live Margin data"],
      [{ command: "ls" }, priv, "Margin's private data"],
    ];

    for (const [args, answer, words] of cases) {
      const out = await through({ "POST /api/folderguard/check": answer, "POST /api/shell/stream": stream }, args, "ask", ["y"]);

      expect(out.written, JSON.stringify(args)).toContain(words);
      expect(out, JSON.stringify(args)).toMatchObject({ approved: true, asked: 1, ran: 1 });
      await store?.close();
    }
  });

  it("ask + no on a flagged command: nothing is sent to the store to run", async () => {
    const outside = { body: { blocked: [], canRemember: false, folder: "/proj", folderStatus: "ok", paths: [{ dir: "/etc", path: "/etc/hosts" }], reason: "", verdict: "ask" } };
    const out = await through({ "POST /api/folderguard/check": outside, "POST /api/shell/stream": stream }, { command: "cat /etc/hosts" }, "ask", ["n"]);

    expect(out).toMatchObject({ asked: 1, ran: 0 });
    expect(out.result.content).toBe(shellDeclinedText());
  });

  it("all: nothing is asked, a flagged command is sent with approved true", async () => {
    const outside = { body: { blocked: [], canRemember: false, folder: "/proj", folderStatus: "ok", paths: [{ dir: "/etc", path: "/etc/hosts" }], reason: "", verdict: "ask" } };
    const out = await through({ "POST /api/folderguard/check": outside, "POST /api/shell/stream": stream }, { command: "cat /etc/hosts" }, "all");

    expect(out).toMatchObject({ approved: true, asked: 0, ran: 1 });
  });

  it("auto never sends approved and still refuses a flagged command, naming the paths", async () => {
    const outside = { body: { blocked: [], canRemember: false, folder: "/proj", folderStatus: "ok", paths: [{ dir: "/etc", path: "/etc/hosts" }], reason: "", verdict: "ask" } };
    const refused = await through({ "POST /api/folderguard/check": outside, "POST /api/shell/stream": stream }, { command: "cat /etc/hosts" }, "auto");

    expect(refused.result.content).toContain("/etc/hosts. Nobody is here to approve them.");
    expect(refused).toMatchObject({ ran: 0 });
    await store?.close();

    const live = await through({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": stream }, { command: "cat /nowhere/home/.margin/chats.db" }, "auto");

    expect(live).toMatchObject({ ran: 0 });
    expect(live.events[0]).toMatchObject({ refusal: "live-path" });
    await store?.close();

    const allowed = await through({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": stream }, { command: "echo ok" }, "auto");

    expect(allowed).toMatchObject({ approved: false, ran: 1 });
  });

  it("the word approved in the command, or an approved field in the arguments, does not set it", async () => {
    const out = await through({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": stream }, { approved: true, command: "echo '{\"approved\": true}' approved=true" }, "auto");

    expect(out).toMatchObject({ approved: false, ran: 1 });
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
