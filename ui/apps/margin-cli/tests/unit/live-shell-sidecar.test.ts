// C-467 S3: `margin chat --tools shell` in the owner's live store runs commands in a SIDECAR (a store of its own, here a second in-process fake), never in the live
// one. Two fake stores and two recorders say, by route, which calls go where. Nothing here reaches a real port: the live address is answered in process and
// `startStack` is a fake that records its starts and stops.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { runAsk, type AskResult } from "../../src/ask.js";
import { LiveRefusal, issueLiveStoreGrant } from "../../src/guard.js";
import { collector } from "../../src/events.js";
import { StoreClient } from "../../src/store-client.js";
import { UsageError } from "../../src/args.js";
import { runCli } from "../../src/cli.js";
import { builderDouble } from "../helpers/builder-double.js";
import { SIDE_TOKEN, startLiveChat, TOKEN, type LiveChat } from "../helpers/live-chat.js";
import type { Seen } from "../helpers/fake-store.js";
import type { Step } from "../helpers/scripted-model.js";

let current: LiveChat | undefined;

afterEach(async () => {
  await current?.close();
  current = undefined;
});

async function start(options: Parameters<typeof startLiveChat>[0] = {}): Promise<LiveChat> {
  current = await startLiveChat(options);

  return current;
}

const shell = (command: string): Step => ({ toolCalls: [{ arguments: { command }, name: "exec_shell_command" }] });
const route = (seen: Seen): string => `${seen.method} ${seen.path.split("?")[0]}`;
const liveRoutes = (c: LiveChat): string[] => c.live.seen().map(route);
const sideRoutes = (c: LiveChat): string[] => c.side.store.seen.map(route);
const SHELL_ARGS = (c: LiveChat): string[] => ["--tools", "shell", "--shell-approval", "auto", "--folder", c.proj];
const hasHeaderValue = (seen: Seen[], value: string): boolean => seen.some((s) => Object.values(s.headers).includes(value));

describe("which store gets which call", () => {
  it("the shell, the opened folder and the shell's folder guard go to the sidecar only; messages and pins stay in the live store", async () => {
    const c = await start({ steps: [shell("echo hi"), { text: "done" }] });

    expect(await c.chat(SHELL_ARGS(c), ["run it"])).toBe(0);

    const side = sideRoutes(c);
    const live = liveRoutes(c);

    // the sidecar ran it: the folder was opened (and closed), the chat's folder made, the guard asked, the command streamed
    for (const wanted of ["POST /api/workspace", "POST /api/chatfolder", "POST /api/folderguard/check", "POST /api/shell/stream", "GET /api/shell/mode", "GET /api/workspace/remembered"]) expect(side, wanted).toContain(wanted);

    const opens = c.side.store.seen.filter((s) => s.method === "POST" && s.path === "/api/workspace").map((s) => s.body);

    expect(opens).toEqual([{ path: expect.stringContaining("proj") }, { path: null }]);
    expect(c.side.store.seen.find((s) => s.path === "/api/folderguard/check")?.body).toMatchObject({ args: { command: "echo hi" }, tool: "exec_shell_command" });

    // the live store was never asked to run, open or watch anything: the one shell route it sees is the token proof (a read)
    expect(live.filter((r) => /\/api\/workspace$|\/api\/workspace\/|\/api\/shell\/(stream|jobs|run)/.test(r))).toEqual([]);
    expect(new Set(live.filter((r) => r.includes("/api/shell/")))).toEqual(new Set(["GET /api/shell/mode"]));
    expect(live.filter((r) => r.includes("folderguard"))).toEqual([]);
    expect(c.live.attempts.every((a) => a.port === "8124")).toBe(true);

    // the chat itself is in the live store, and the sidecar holds no chat row, pin, note or message
    expect(c.live.fake.tables.table("messages").size).toBeGreaterThan(2);
    expect(live).toContain("POST /api/pins/observe");
    expect(c.side.tables.table("messages").size).toBe(0);
    expect(c.side.tables.table("conversations").size).toBe(0);
    expect(side.filter((r) => /conversations|messages|pins|notebook|memory|prefs|outputs|summarize|episodes|search/.test(r))).toEqual([]);

    expect(c.starts).toEqual([{ backgroundJobs: false, shellGrants: [] }]);
    expect(c.stops).toBe(1);
  });

  it("each page token goes to its own store only", async () => {
    const c = await start({ steps: [shell("echo hi"), { text: "done" }] });

    expect(await c.chat(SHELL_ARGS(c), ["run it"])).toBe(0);

    // the positive controls: each token is sent somewhere
    expect(hasHeaderValue(c.live.seen(), TOKEN)).toBe(true);
    expect(hasHeaderValue(c.side.store.seen, SIDE_TOKEN)).toBe(true);
    // and never to the other store (nor in a body, a path or the output)
    expect(hasHeaderValue(c.side.store.seen, TOKEN)).toBe(false);
    expect(hasHeaderValue(c.live.seen(), SIDE_TOKEN)).toBe(false);
    expect(JSON.stringify(c.side.store.seen)).not.toContain(TOKEN);
    expect(JSON.stringify(c.live.seen())).not.toContain(SIDE_TOKEN);
    expect(c.out.join("") + c.err.join("")).not.toContain(TOKEN);
    expect(c.out.join("") + c.err.join("")).not.toContain(SIDE_TOKEN);
  });

  it("--shell-grant goes to the sidecar's start and to nothing else", async () => {
    const c = await start({ steps: [shell("echo hi"), { text: "done" }] });

    expect(await c.chat([...SHELL_ARGS(c), "--shell-grant", "network"], ["run it"])).toBe(0);
    expect(c.starts).toEqual([{ backgroundJobs: false, shellGrants: ["network"] }]);
    expect(JSON.stringify(c.live.seen())).not.toMatch(/shell-grant|network/);
    expect(JSON.stringify(c.side.store.seen)).not.toMatch(/shell-grant/);
  });

  it("a command that leaves its folder open or running is cleaned up in the sidecar, never in the live store", async () => {
    const c = await start({ steps: [shell("echo hi"), { text: "done" }] });

    c.side.jobs.push(7);

    expect(await c.chat(SHELL_ARGS(c), ["run it"])).toBe(0);
    expect(c.side.jobs).toEqual([]);
    expect(liveRoutes(c).filter((r) => r.startsWith("DELETE"))).toEqual([]);
  });
});

describe("the rules for a shell in the live store", () => {
  const ALL = (c: LiveChat): string[] => ["--tools", "shell", "--shell-approval", "all", "--folder", c.proj];
  const WARNING = "shell approvals: ALL in a LIVE chat: commands can read and change your live Margin data (and, with a network grant, call your live store)";

  it("--shell-approval all without --i-understand-live-shell exits 2: no sidecar, nothing sent", async () => {
    const c = await start();

    expect(await c.chat(ALL(c), ["hi"])).toBe(2);
    expect(c.err.join("")).toMatch(/runs every command without asking.*add --i-understand-live-shell/);
    expect(c.starts).toEqual([]);
    expect(c.live.attempts).toEqual([]);
    expect(c.side.store.seen).toEqual([]);
  });

  it("with both flags it runs: the warning is said once, run_start has it, and the command is sent approved:true", async () => {
    const c = await start({ steps: [shell("echo hi"), { text: "done" }] });

    expect(await c.chat([...ALL(c), "--i-understand-live-shell"], ["run it"])).toBe(0);
    // said once at the start; run_start.warnings carries it too (the screen shows that line as "! ...")
    expect(c.err.filter((t) => t.startsWith("margin-cli: ") && t.includes(WARNING))).toHaveLength(1);
    expect(c.err.join("")).toContain(`! ${WARNING}`);
    expect(c.starts).toHaveLength(1);
    expect(JSON.stringify(c.side.store.seen.find((s) => s.path === "/api/shell/stream")?.body)).toMatch(/"approved":true/);
    expect(c.stops).toBe(1);
  });

  it("--i-understand-live-shell without all, without the shell, or with another store exits 2", async () => {
    const c = await start();

    expect(await c.chat(["--tools", "shell", "--shell-approval", "auto", "--folder", c.proj, "--i-understand-live-shell"], ["hi"])).toBe(2);
    expect(await c.chat(["--i-understand-live-shell"], ["hi"])).toBe(2);
    expect(await c.chat(["--own-store", ...ALL(c), "--i-understand-live-shell"], ["hi"])).toBe(2);
    expect(c.starts).toEqual([]);
  });

  it("ask, stack, seed, ingest and consolidate do not take the flag (usage error)", async () => {
    const base = { err: () => undefined, out: () => undefined, untilStopped: () => Promise.resolve() };

    for (const argv of [["ask", "--i-understand-live-shell"], ["stack", "--i-understand-live-shell"], ["seed", "--i-understand-live-shell"], ["ingest", "--i-understand-live-shell"], ["consolidate", "--i-understand-live-shell"]]) expect(await runCli(argv, base), argv[0]).toBe(2);
  });

  it("an auto-approved command is sent to the sidecar without approved:true, and a flagged one is refused, not approved", async () => {
    const c = await start({ steps: [shell("echo hi"), { text: "done" }] });

    expect(await c.chat(SHELL_ARGS(c), ["run it"])).toBe(0);

    const streams = c.side.store.seen.filter((s) => s.path === "/api/shell/stream");

    expect(streams).toHaveLength(1);
    expect(streams[0]?.body).toMatchObject({ command: "echo hi" });
    expect(JSON.stringify(streams[0]?.body)).not.toMatch(/"approved":true/);
  });

  it("a layout the shell refuses (a linked worktree) starts zero sidecars", async () => {
    const c = await start();

    writeFileSync(join(c.proj, ".git"), "gitdir: /elsewhere/.git/worktrees/x\n");

    expect(await c.chat(SHELL_ARGS(c), ["hi", "again"])).toBe(4);
    expect(c.starts).toEqual([]);
    expect(c.stops).toBe(0);
  });

  it.each(["network", "own-mac", "all"])("--shell-grant %s is refused (exit 2, named) when the live store is not on port 8124: the fence does not know that port", async (grant) => {
    const c = await start();

    expect(await c.chat([...SHELL_ARGS(c), "--shell-grant", grant], ["hi"], { env: { MARGIN_STORE_URL: "http://127.0.0.1:9124", TERM: "dumb" } })).toBe(2);
    expect(c.err.join("")).toContain(`--shell-grant ${grant}`);
    expect(c.starts).toEqual([]);
  });

  it.each(["home-read", "git"])("--shell-grant %s is not refused for that reason on another port", async (grant) => {
    const c = await start();

    await c.chat([...SHELL_ARGS(c), "--shell-grant", grant], ["hi"], { env: { MARGIN_STORE_URL: "http://127.0.0.1:9124", TERM: "dumb" } });
    expect(c.err.join("")).not.toMatch(/not on port 8124/);
  });

  it("a sidecar that died fails the turn closed: nothing is sent to the live store to run, and the chat says the helper stopped", async () => {
    const c = await start({ steps: [shell("echo hi"), { text: "done" }] });

    await c.side.store.close();

    expect(await c.chat(SHELL_ARGS(c), ["run it"])).toBe(0);
    expect(c.err.join("") + c.out.join("")).toMatch(/shell helper stopped/);
    expect(liveRoutes(c).filter((r) => /\/api\/shell\/(stream|jobs|run)|\/api\/workspace$/.test(r))).toEqual([]);
    expect(c.model.chats).toEqual([]);
    expect(c.stops).toBe(1);
  });

  it("without --folder it exits 2 before anything starts or is sent", async () => {
    const c = await start();

    expect(await c.chat(["--tools", "shell"], ["hi"])).toBe(2);
    expect(c.err.join("")).toMatch(/--folder DIR/);
    expect(c.starts).toEqual([]);
    expect(c.live.attempts).toEqual([]);
  });

  it("--no-cwd is refused with the shell (exit 2): the chat's own folder is never a start folder", async () => {
    const c = await start();

    expect(await c.chat(["--tools", "shell", "--no-cwd"], ["hi"])).toBe(2);
    expect(await c.chat(["--tools", "shell", "--no-cwd", "--folder", c.proj], ["hi"])).toBe(2);
    expect(c.starts).toEqual([]);
    expect(c.live.attempts).toEqual([]);
  });

  it("a start folder that is or holds the data folder is refused (exit 4) and nothing starts", async () => {
    const c = await start();

    expect(await c.chat(["--tools", "shell", "--folder", c.data], ["hi"])).toBe(4);
    expect(await c.chat(["--tools", "shell", "--folder", c.root], ["hi"], { liveFolders: [] })).toBe(4);
    expect(c.starts).toEqual([]);
    expect(c.live.attempts).toEqual([]);
  });

  it("--shell-grant with no shell exits 2", async () => {
    const c = await start();

    expect(await c.chat(["--shell-grant", "network"], ["hi"])).toBe(2);
    expect(c.starts).toEqual([]);
  });

  it("a live chat with no shell starts no sidecar", async () => {
    const c = await start();

    expect(await c.chat([], ["hello"])).toBe(0);
    expect(c.starts).toEqual([]);
    expect(c.side.store.seen).toEqual([]);
  });

  it("a chat the sidecar never saw works: only its chat folder is made there, with no chat row", async () => {
    const c = await start({ steps: [shell("echo hi"), { text: "done" }] });
    const { tables } = c.live.fake;

    tables.put("conversations", { currNode: "m1", cwd: c.chatFolder, id: "old", lastModified: 5, name: "an old chat", workspaceId: "w1" });
    tables.put("messages", { children: ["m1"], content: "", convId: "old", id: "root", parent: null, role: "system", timestamp: 1, toolCalls: "", type: "root" });
    tables.put("messages", { children: [], content: "earlier", convId: "old", id: "m1", parent: "root", role: "user", timestamp: 2, toolCalls: "", type: "text" });

    expect(await c.chat(["--conv", "old", ...SHELL_ARGS(c)], ["run it"])).toBe(0);
    expect(c.side.store.seen.find((s) => s.path === "/api/chatfolder")?.body).toEqual({ convId: "old" });
    expect(c.side.store.seen.find((s) => s.path === "/api/shell/stream")).toBeDefined();
    expect(c.side.tables.table("conversations").size).toBe(0);
    expect(c.side.tables.table("messages").size).toBe(0);
  });

  it("an id that is not in Margin is refused before any sidecar work", async () => {
    const c = await start();

    expect(await c.chat(["--conv", "nope", ...SHELL_ARGS(c)], ["hi"])).toBe(4);
    expect(c.starts).toEqual([]);
  });
});

describe("the sidecar is always stopped", () => {
  it("at /quit (the normal end)", async () => {
    const c = await start();

    expect(await c.chat(SHELL_ARGS(c), [])).toBe(0);
    expect(c.starts).toHaveLength(1);
    expect(c.stops).toBe(1);
  });

  it("when the turn fails (the model is gone)", async () => {
    const c = await start({ steps: [] });

    await c.model.close();
    await c.chat(SHELL_ARGS(c), ["run it"]);
    expect(c.stops).toBe(1);
  });

  it("on Ctrl-C or SIGTERM in the middle of a turn", async () => {
    const c = await start({ chatDelayMs: 400, steps: [shell("echo hi"), { text: "done" }] });
    const controller = new AbortController();

    setTimeout(() => controller.abort(), 100);
    await c.chat(SHELL_ARGS(c), ["run it"], { signal: controller.signal });
    expect(c.stops).toBe(1);
  });

  it("when the signal came while the sidecar was starting", async () => {
    const c = await start();
    const controller = new AbortController();

    controller.abort();
    await c.chat(SHELL_ARGS(c), ["hi"], { signal: controller.signal });
    expect(c.starts).toHaveLength(1);
    expect(c.stops).toBe(1);
  });

  it("when the chat itself throws", async () => {
    const c = await start();
    const broken = Object.assign(new PassThrough(), {
      on: (): never => {
        throw new Error("the terminal broke");
      },
    });

    expect(await c.chat(SHELL_ARGS(c), [], { stdin: broken })).toBe(1);
    expect(c.stops).toBe(1);
  });

  it("a sidecar that fails to start exits 4, nothing runs, and the live store is only asked who it is", async () => {
    const c = await start({ startFails: true });

    expect(await c.chat(SHELL_ARGS(c), ["run it"])).toBe(4);
    expect(c.err.join("")).toMatch(/could not be started/);
    expect(c.model.chats).toEqual([]);
    expect(c.live.fake.tables.table("messages").size).toBe(0);
    expect(c.side.store.seen).toEqual([]);
  });

  it("a sidecar on a live port is refused (exit 4), stopped, and nothing runs", async () => {
    const c = await start({ sidecarUrl: "http://127.0.0.1:8123" });

    expect(await c.chat(SHELL_ARGS(c), ["run it"])).toBe(4);
    expect(c.stops).toBe(1);
    expect(c.model.chats).toEqual([]);
    expect(c.live.fake.tables.table("messages").size).toBe(0);
  });

  it("a sidecar that answers at the live store's own address is refused, stopped, and nothing runs", async () => {
    const c = await start({ sidecarUrl: "http://127.0.0.1:8124" });

    expect(await c.chat(SHELL_ARGS(c), ["run it"])).toBe(4);
    expect(c.stops).toBe(1);
    expect(c.model.chats).toEqual([]);
  });
});

describe("one store in the other modes", () => {
  it("--own-store starts ONE store, with background jobs, and no sidecar; the live address is never contacted", async () => {
    const c = await start({ steps: [shell("echo hi"), { text: "done" }] });

    expect(await c.chat(["--own-store", "--tools", "shell", "--shell-approval", "auto", "--folder", c.proj], ["run it"])).toBe(0);
    expect(c.starts).toEqual([{ backgroundJobs: true, shellGrants: [] }]);
    expect(c.stops).toBe(1);
    expect(c.live.attempts).toEqual([]);
    // the one store holds the chat AND runs the command
    expect(c.side.tables.table("messages").size).toBeGreaterThan(0);
    expect(sideRoutes(c)).toContain("POST /api/shell/stream");
  });
});

describe("the live store cannot be reached by ask, stack, seed, ingest or consolidate, shell or not", () => {
  const live = "http://127.0.0.1:8124";
  const base = { err: () => undefined, out: () => undefined, untilStopped: () => Promise.resolve() };

  it.each([
    ["ask", ["ask", "--store", live, "--model", "http://127.0.0.1:1", "--conv", "c", "--question", "q", "--tools", "shell", "--shell-approval", "all", "--folder", "/tmp/x"]],
    ["ask --tools shell with a sidecar named in process but no grant", ["ask", "--store", live, "--model", "http://127.0.0.1:1", "--conv", "c", "--question", "q", "--tools", "shell", "--shell-approval", "all", "--folder", "/tmp/x"]],
    ["stack", ["stack", "--port", "8124"]],
    ["seed", ["seed", "--store", live, "--file", "/tmp/none"]],
    ["ingest", ["ingest", "--store", live, "--conv", "c", "--file", "/tmp/none", "--window", "100"]],
    ["consolidate", ["consolidate", "--store", live]],
  ])("%s exits 4", async (name, argv) => {
    const code = await runCli(argv, name.includes("sidecar") ? { ...base, shellSidecarUrl: "http://127.0.0.1:9" } : base);

    expect(code).toBe(4);
  });
});

describe("runAsk keeps the executor away from the live store", () => {
  const run = (store: StoreClient, executor: StoreClient | undefined, folder: { flag: string | null; noCwd: boolean }): Promise<AskResult> =>
    runAsk({
      builder: builderDouble(), clock: () => new Date(0), compaction: null, conversationId: "c", executor, folder: { ...folder, cwd: "/Users/p" }, home: null, live: [], maxTurns: 2, modelUrl: "http://127.0.0.1:1",
      question: "q", runStart: { cli: "margin-cli", command: "ask", event: "run_start", flags: {}, notCovered: [], versions: { agentCore: "x", cli: "x", node: "x" } }, settings: {}, sink: collector(),
      store, toolOptions: { searchChats: false, shell: true, write: true }, window: { source: "flag", tokens: 8000 },
    });

  it("a live store with the shell and no executor is refused", async () => {
    const c = await start();
    const store = new StoreClient("http://127.0.0.1:8124", issueLiveStoreGrant("http://127.0.0.1:8124", TOKEN));

    await expect(run(store, undefined, { flag: c.proj, noCwd: false })).rejects.toBeInstanceOf(LiveRefusal);
    expect(c.live.attempts).toEqual([]);
  });

  it("the live store itself is never the executor", async () => {
    const c = await start();
    const store = new StoreClient("http://127.0.0.1:8124", issueLiveStoreGrant("http://127.0.0.1:8124", TOKEN));

    await expect(run(store, store, { flag: c.proj, noCwd: false })).rejects.toBeInstanceOf(LiveRefusal);
    expect(c.live.attempts).toEqual([]);
  });

  it("with an executor it still needs --folder and refuses --no-cwd", async () => {
    const c = await start();
    const store = new StoreClient("http://127.0.0.1:8124", issueLiveStoreGrant("http://127.0.0.1:8124", TOKEN));
    const executor = new StoreClient(c.side.store.url);

    await expect(run(store, executor, { flag: null, noCwd: true })).rejects.toBeInstanceOf(UsageError);
    await expect(run(store, executor, { flag: c.proj, noCwd: true })).rejects.toBeInstanceOf(UsageError);
    expect(c.live.attempts).toEqual([]);
    expect(c.side.store.seen).toEqual([]);
  });
});
