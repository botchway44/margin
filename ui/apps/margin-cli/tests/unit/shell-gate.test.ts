// The per-call gate of the shell tool, in the app's order, with the exact sentences; `approved` is false without a person; the timeout is cut to 280 s; the result is agent-core's.
import { refusalText, shellResultText, unansweredReason } from "@margin/agent-core";
import type { ToolCall } from "@ggml-org/llama-harness";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ShellEvent } from "../../src/events.js";
import { isRecord } from "../../src/json.js";
import { StoreClient } from "../../src/store-client.js";
import { createRunTools, type ToolEnv } from "../../src/tools/index.js";
import { fakeStore, type Answer, type FakeStore } from "../helpers/fake-store.js";

let store: FakeStore | undefined;
let work: string;
let live: string;

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-shell-gate-"));
  live = join(work, "fake-live", ".margin");
  mkdirSync(live, { recursive: true });
  mkdirSync(join(work, "proj"));
});

afterAll(() => rmSync(work, { force: true, recursive: true }));

afterEach(async () => {
  await store?.close();
  store = undefined;
});

const verdict = (v: string, extra: object = {}): Answer => ({ body: { blocked: [], canRemember: false, folder: "/proj", folderStatus: "ok", paths: [], reason: "", verdict: v, ...extra } });
const stream = (...rows: object[]): Answer => ({ body: null, raw: rows.map((r) => `${JSON.stringify(r)}\n`).join("") });
const DONE = { done: { exit_code: 0, fence_refused: false, output: "hello\n", seconds: 0.1, nested: false, survivors: 0, timed_out: false } };

function callOf(args: object | string, id = "call_1"): ToolCall {
  return { function: { arguments: typeof args === "string" ? args : JSON.stringify(args), name: "exec_shell_command" }, id, type: "function" };
}

async function gate(routes: Record<string, Answer>, args: object | string, recheck = true, grants: string[] = []) {
  store = await fakeStore({ "GET /api/ui-token": { body: { token: "t" } }, ...routes });

  const events: ShellEvent[] = [];
  const unsafeReasons: string[] = [];
  const env: ToolEnv = {
    clock: () => new Date(0),
    conversationId: "c1",
    extraRoots: [],
    folder: "/chat/work",
    home: join(work, "fake-home"),
    live: [live],
    modelUrl: "http://127.0.0.1:1",
    notes: { aliases: [], allowed: [], dataDir: null, episodesDir: null, folderList: [], folderText: "", project: false, text: "" },
    shell: { conversationId: "c1", grants, emit: (e) => void events.push(e), onUnsafe: (reason) => void unsafeReasons.push(reason), recheckMode: async () => recheck, unsafe: () => unsafeReasons[0] ?? null, home: join(work, "fake-home"), live: [live], startFolder: join(work, "proj"), store: new StoreClient(store.url) },
    store: new StoreClient(store.url),
    write: true,
  };
  const tools = createRunTools([{ function: { name: "exec_shell_command", parameters: {} }, type: "function" }], env);
  const result = await tools[0].execute(callOf(args), { pauseTimeout: () => () => undefined, signal: new AbortController().signal, update: () => undefined });
  const sent = (path: string) => store?.seen.filter((s) => s.path === path) ?? [];

  return { events, result, sent, unsafeReasons };
}

describe("the gate, in order, with the exact sentences", () => {
  it("1. arguments that are not an object with a command: the existing words, nothing asked", async () => {
    for (const args of ["[1]", "not json", { command: "" }, { command: 5 }, {}]) {
      const { result, sent, events } = await gate({}, args);

      expect(result.content).toBe("Error: the arguments of exec_shell_command are not a JSON object.");
      expect(sent("/api/folderguard/check")).toEqual([]);
      expect(events[0]).toMatchObject({ ran: false, refusal: "arguments" });
    }
  });

  it("2. background:true is refused with the shared sentence, before anything is sent", async () => {
    const { result, sent, events } = await gate({}, { background: true, command: "sleep 100 &" });

    expect(result.content).toBe(refusalText("exec_shell_command with background", "approvals"));
    expect(result.isError).toBe(true);
    expect(sent("/api/folderguard/check")).toEqual([]);
    expect(sent("/api/shell/stream")).toEqual([]);
    expect(events[0]).toMatchObject({ ran: false, refusal: "background" });
  });

  it("3. a command naming the owner's live folder is blocked by the scan, before the store is asked", async () => {
    const { result, sent, events } = await gate({}, { command: `cat ${join(live, "chats.db")}` });

    expect(result.content).toContain("is the owner's live Margin data, which margin-cli never reads or writes. Do not try another way around this.");
    expect(result.content.startsWith("Blocked: ")).toBe(true);
    expect(sent("/api/folderguard/check")).toEqual([]);
    expect(events[0]?.refusal).toBe("live-path");
  });

  it("5. the store's guard: ask is REFUSED (never asked), with the shared sentence", async () => {
    const { result, sent, events } = await gate({ "POST /api/folderguard/check": verdict("ask", { paths: [{ dir: "/etc" }] }) }, { command: "cat /etc/hosts" });

    expect(result.content).toBe(refusalText("exec_shell_command outside the working folder", "approvals"));
    expect(result.isError).toBe(true);
    expect(sent("/api/shell/stream")).toEqual([]);
    expect(events[0]).toMatchObject({ ran: false, refusal: "guard-ask" });
  });

  it("5b. ask with named paths: the refusal names the paths the store flagged", async () => {
    const { result, sent, events } = await gate({ "POST /api/folderguard/check": verdict("ask", { paths: [{ dir: "/x/outside", path: "/x/outside/a.ts" }] }) }, { command: "cat /etc/hosts" });

    expect(result.content).toContain("/x/outside/a.ts");
    expect(result.isError).toBe(true);
    expect(sent("/api/shell/stream")).toEqual([]);
    expect(events[0]).toMatchObject({ ran: false, refusal: "guard-ask" });
  });

  it("5. the store's guard: blocked says its reason, and nothing runs", async () => {
    const { result, sent, events } = await gate({ "POST /api/folderguard/check": verdict("blocked", { reason: "That reaches Margin's private data." }) }, { command: "ls" });

    expect(result.content).toBe("Not run: That reaches Margin's private data.");
    expect(sent("/api/shell/stream")).toEqual([]);
    expect(events[0]?.refusal).toBe("guard-blocked");
  });

  it("5. no verdict (a 500, an unknown verdict, silence) is NOT run", async () => {
    const silent: Answer[] = [{ body: { error: "x" }, status: 500 }, { body: { verdict: "maybe" } }, { body: { nope: 1 } }, { body: { error: "x" }, status: 404 }];

    for (const answer of silent) {
      const { result, sent, events } = await gate({ "POST /api/folderguard/check": answer }, { command: "ls" });

      expect(result.content).toBe(`Not run: ${unansweredReason("exec_shell_command")}`);
      expect(sent("/api/shell/stream")).toEqual([]);
      expect(events[0]?.refusal).toBe("guard-unanswered");
    }
  });

  it("allow: the guard is asked with the command and the start folder, then it runs; approved is false with no person and the result is agent-core's text", async () => {
    const { result, sent, events } = await gate({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": stream({ job: 3 }, { text: "hello\n" }, DONE) }, { background: false, command: "echo hello", timeout: 30 });
    const asked = sent("/api/folderguard/check")[0]?.body;
    const ran = sent("/api/shell/stream")[0]?.body;

    expect(isRecord(asked) && asked.folder).toBe(join(work, "proj"));
    expect(isRecord(asked) && asked.args).toEqual({ command: "echo hello" });
    expect(ran).toEqual({ command: "echo hello", approved: false, timeout: 30 });
    expect(result.content).toBe(shellResultText(DONE.done).content);
    expect(result.content).toContain("[exit code 0]");
    expect(events[0]).toMatchObject({ exitCode: 0, fenceRefused: false, ran: true, refusal: null, timedOut: false, outputChars: 6 });
    expect(events[0]?.outputSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("the timeout is cut to 280 s (a longer one would outlive Node's fetch); a short one, and none, pass", async () => {
    const routes = { "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": stream(DONE) };

    const cases: [number | undefined, number | undefined][] = [[600, 280], [281, 280], [100, 100], [undefined, undefined], [0, undefined], [12.6, 13]];

    for (const [asked, sentTimeout] of cases) {
      const { sent } = await gate(routes, { command: `echo ${String(asked)}`, ...(asked === undefined ? {} : { timeout: asked }) });
      const body = sent("/api/shell/stream")[0]?.body;

      expect(isRecord(body) ? body.timeout : "no body", String(asked)).toBe(sentTimeout);
      await store?.close();
    }
  });

  it("a non-zero exit and a fence refusal come back as errors with the app's words, and the event says so", async () => {
    const refused = { done: { exit_code: 1, fence_refused: true, output: "touch: /x/y: Operation not permitted\n", timed_out: false } };
    const { result, events } = await gate({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": stream(refused) }, { command: "touch /x/y" });

    expect(result.isError).toBe(true);
    expect(result.content).toBe(shellResultText(refused.done).content);
    expect(events[0]).toMatchObject({ exitCode: 1, fenceRefused: true, ran: true });
  });

  it("the store's 503 (no fence) is the shared sentence and the event says store-503", async () => {
    const { result, events } = await gate({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": { body: { error: "no fence" }, status: 503 } }, { command: "ls" });

    expect(result.content).toContain("The shell is not available on this machine");
    expect(events[0]).toMatchObject({ ran: false, refusal: "store-503" });
  });

  it("after every command the survivors are read: zero is clean, and the event carries the count", async () => {
    const { events, unsafeReasons } = await gate({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": stream(DONE) }, { command: "echo hello" });

    expect(unsafeReasons).toEqual([]);
    expect(events[0]?.survivors).toBe(0);
  });

  it("a survivor stops the run (the run is told once, with the count); a store that does not say, or a stream that broke, counts as a survivor", async () => {
    const routes = (done: Answer) => ({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": done });
    const withSurvivors = await gate(routes(stream({ done: { ...DONE.done, survivors: 2 } })), { command: "echo hello" });

    expect(withSurvivors.unsafeReasons).toEqual(["2 process(es) still running after the command"]);
    expect(withSurvivors.events[0]?.survivors).toBe(2);
    await store?.close();

    const silent = await gate(routes(stream({ done: { exit_code: 0, output: "x" } })), { command: "echo hello" });

    expect(silent.unsafeReasons[0]).toContain("did not say whether");
    await store?.close();

    const broken = await gate(routes(stream({ job: 1 }, { text: "half" })), { command: "echo hello" });

    expect(broken.unsafeReasons[0]).toContain("stream broke");
  });

  it("a 403 from the store re-checks its mode: still headless, nothing; no longer headless, the run is stopped", async () => {
    const routes = { "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": { body: { error: "token" }, status: 403 } };

    expect((await gate(routes, { command: "ls" }, true)).unsafeReasons).toEqual([]);
    await store?.close();
    expect((await gate(routes, { command: "ls" }, false)).unsafeReasons).toEqual(["the store no longer reports its headless shell mode"]);
  });

  it("once the run is unsafe the file tools are refused with the sentence, before llama-server is asked", async () => {
    store = await fakeStore({ "GET /api/ui-token": { body: { token: "t" } } });

    const asked: string[] = [];
    const fetchImpl: typeof fetch = async (input) => (asked.push(String(input)), new Response("{}"));
    const env: ToolEnv = {
      clock: () => new Date(0), conversationId: "c1", extraRoots: [], fetchImpl, folder: "/chat/work", home: "/nowhere", live: [], modelUrl: "http://127.0.0.1:1",
      notes: { aliases: [], allowed: [], dataDir: null, episodesDir: null, folderList: [], folderText: "", project: false, text: "" },
      shell: { conversationId: "c1", emit: () => undefined, home: null, live: [], onUnsafe: () => undefined, recheckMode: async () => true, startFolder: "/proj", store: new StoreClient(store.url), unsafe: () => "1 process(es) still running after the command" },
      store: new StoreClient(store.url), write: true,
    };
    const names = ["read_file", "grep_search", "file_glob_search", "write_file", "edit_file"];
    const tools = createRunTools(names.map((name) => ({ function: { name, parameters: {} }, type: "function" as const })), env);

    for (const tool of tools) {
      const result = await tool.execute({ function: { arguments: JSON.stringify({ content: "x", path: "a.txt" }), name: tool.definition.function.name }, id: "c", type: "function" }, { pauseTimeout: () => () => undefined, signal: new AbortController().signal, update: () => undefined });

      expect(result.isError).toBe(true);
      expect(result.content).toContain("the file tools are switched off for the rest of the run");
    }

    expect(asked).toEqual([]);
  });

  it("a nested git repository or gitlink reported by the store is handled exactly like a survivor: the run is stopped, with its reason in the event", async () => {
    const routes = (done: Answer) => ({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": done });
    const nested = await gate(routes(stream({ done: { ...DONE.done, nested: true } })), { command: "git init sub" });

    expect(nested.unsafeReasons).toHaveLength(1);
    expect(nested.unsafeReasons[0]).toContain("nested git repository or submodule link");
    expect(nested.events[0]).toMatchObject({ nested: true, ran: true });
    await store?.close();

    const clean = await gate(routes(stream(DONE)), { command: "echo hello" });

    expect(clean.unsafeReasons).toEqual([]);
    expect(clean.events[0]?.nested).toBe(false);
    await store?.close();

    const silent = await gate(routes(stream({ done: { exit_code: 0, output: "x", survivors: 0 } })), { command: "echo hello" });

    expect(silent.unsafeReasons[0]).toContain("did not say whether the command introduced a nested");
  });

  it("a 409 from the store (it refuses the folder after a survivor or a nested repository) stops the run, on the shell route and on the folder guard the file tools use", async () => {
    const refused = await gate({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": { body: { error: "a process from an earlier command is still running" }, status: 409 } }, { command: "ls" });

    expect(refused.unsafeReasons[0]).toContain("refuses this folder");
    await store?.close();

    const guard409 = await gate({ "POST /api/folderguard/check": { body: { error: "a process from an earlier command is still running" }, status: 409 } }, { command: "ls" });

    expect(guard409.unsafeReasons[0]).toContain("the store refuses this folder");
    expect(guard409.events[0]).toMatchObject({ ran: false, refusal: "guard-unanswered" });
    await store?.close();

    store = await fakeStore({ "GET /api/ui-token": { body: { token: "t" } }, "POST /api/folderguard/check": { body: { error: "a process from an earlier command is still running" }, status: 409 } });

    const reasons: string[] = [];
    const env: ToolEnv = {
      clock: () => new Date(0), conversationId: "c1", extraRoots: [], fetchImpl: async () => new Response("{}"), folder: "/chat/work", home: "/nowhere", live: [], modelUrl: "http://127.0.0.1:1",
      notes: { aliases: [], allowed: [], dataDir: null, episodesDir: null, folderList: [], folderText: "", project: false, text: "" },
      shell: { conversationId: "c1", emit: () => undefined, home: null, live: [], onUnsafe: (r) => void reasons.push(r), recheckMode: async () => true, startFolder: "/proj", store: new StoreClient(store.url), unsafe: () => reasons[0] ?? null },
      store: new StoreClient(store.url), write: true,
    };
    const [tool] = createRunTools([{ function: { name: "read_file", parameters: {} }, type: "function" }], env);
    const result = await tool.execute({ function: { arguments: JSON.stringify({ path: "a.txt" }), name: "read_file" }, id: "c", type: "function" }, { pauseTimeout: () => () => undefined, signal: new AbortController().signal, update: () => undefined });

    expect(result.isError).toBe(true);
    expect(reasons[0]).toContain("the store refuses this folder");
  });

  it("with the git grant the owner chose git as in a terminal: nested true, or no nested field at all, does not stop the run; a survivor still does", async () => {
    const routes = (done: Answer) => ({ "POST /api/folderguard/check": verdict("allow"), "POST /api/shell/stream": done });
    const nested = await gate(routes(stream({ done: { ...DONE.done, nested: true } })), { command: "git init sub" }, true, ["git"]);

    expect(nested.unsafeReasons).toEqual([]);
    expect(nested.events[0]).toMatchObject({ ran: true });
    await store?.close();

    const silent = await gate(routes(stream({ done: { exit_code: 0, output: "x", survivors: 0 } })), { command: "git clone . ../x" }, true, ["git"]);

    expect(silent.unsafeReasons).toEqual([]);
    expect(silent.events[0]?.nested).toBeNull();
    await store?.close();

    const survivor = await gate(routes(stream({ done: { exit_code: 0, output: "x", survivors: 1 } })), { command: "git status" }, true, ["git"]);

    expect(survivor.unsafeReasons[0]).toContain("still running");
    await store?.close();

    // the same answers WITHOUT the grant stop the run (the case above, unchanged)
    expect((await gate(routes(stream({ done: { ...DONE.done, nested: true } })), { command: "git init sub" }, true, [])).unsafeReasons).toHaveLength(1);
    await store?.close();
    expect((await gate(routes(stream({ done: { exit_code: 0, output: "x", survivors: 0 } })), { command: "git init sub" }, true, ["network"])).unsafeReasons[0]).toContain("did not say whether");
  });
});
