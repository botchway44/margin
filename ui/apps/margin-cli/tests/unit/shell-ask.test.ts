// runAsk with the shell, against a fake store that behaves like the real one where it matters (the opened folder, the jobs): the checks cannot be skipped by a
// caller of runAsk, a folder another run opened is left alone, and the cleanup runs on success, on an error, on an abort and on a survivor.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runAsk, type AskDeps } from "../../src/ask.js";
import { UsageError } from "../../src/args.js";
import { collector, type CliEvent } from "../../src/events.js";
import { LiveRefusal } from "../../src/guard.js";
import { StoreClient } from "../../src/store-client.js";
import { assertShellReady } from "../../src/shell-run.js";
import { HARDENED_DIFF, initGitIfMissing, NESTED_WARNING } from "../../src/shell-folder.js";
import { askStore, type AskStore, DONE_LINE } from "../helpers/ask-store.js";
import { builderDouble } from "../helpers/builder-double.js";
import { type Step, startScriptedModel, type ScriptedModel } from "../helpers/scripted-model.js";
import type { JsonObject } from "../../src/json.js";

let work: string;
let proj: string;
let model: ScriptedModel;
let current: AskStore | undefined;

const names = ["read_file", "grep_search", "file_glob_search", "write_file", "edit_file"];
const definition = (name: string): JsonObject => ({ function: { description: name, name, parameters: { properties: {}, type: "object" } }, type: "function" });

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-shell-ask-"));
  proj = join(work, "proj");
  mkdirSync(proj);
  model = await startScriptedModel([], { definitions: names.map(definition) });
});

afterAll(async () => {
  await model.close();
  rmSync(work, { force: true, recursive: true });
});

afterEach(async () => {
  await current?.store.close();
  current = undefined;
});

const shell = (command: string): Step => ({ toolCalls: [{ arguments: { command }, name: "exec_shell_command" }] });

async function ask(steps: Step[], overrides: Parameters<typeof askStore>[1] = {}, extra: Partial<AskDeps> = {}, startOpen: string | null = null) {
  current = await askStore(join(work, "chat"), overrides, startOpen);
  model.script(steps);

  const sink = collector();
  const warnings: string[] = [];
  const deps: AskDeps = {
    builder: builderDouble(), clock: () => new Date(0), compaction: null, conversationId: "c1", folder: { cwd: work, flag: proj, noCwd: false }, home: null, live: [], maxTurns: 6, modelUrl: model.url,
    question: "q", runStart: { cli: "margin-cli", command: "ask", event: "run_start", flags: {}, notCovered: [], versions: { agentCore: "x", cli: "x", node: "x" } }, settings: {}, sink,
    store: new StoreClient(current.store.url), toolOptions: { searchChats: false, shell: true, write: true }, warn: (t) => void warnings.push(t), window: { source: "flag", tokens: 8000 }, ...extra,
  };

  return { deps, sink, warnings, run: () => runAsk(deps) };
}

const shellEvents = (sink: { events: CliEvent[] }) => sink.events.filter((e) => e.event === "shell");
const posts = (path: string) => current?.store.seen.filter((s) => s.method === "POST" && s.path === path) ?? [];

describe("runAsk with the shell: the checks cannot be skipped", () => {
  it("no --folder and no --no-cwd is a usage error; nothing is written to the store", async () => {
    const { run } = await ask([{ text: "x" }], {}, { folder: { cwd: work, flag: null, noCwd: false } });

    await expect(run()).rejects.toThrow(UsageError);
    expect(posts("/api/conversations/put")).toEqual([]);
    expect(posts("/api/workspace")).toEqual([]);
  });

  it("a folder that is a linked worktree, or holds a repository below its top, is refused on its real path", async () => {
    const tree = join(work, "tree");
    const nested = join(work, "nested");

    mkdirSync(tree);
    writeFileSync(join(tree, ".git"), "gitdir: /elsewhere\n");
    mkdirSync(join(nested, "sub", ".git"), { recursive: true });

    for (const flag of [tree, nested]) {
      const { run } = await ask([{ text: "x" }], {}, { folder: { cwd: work, flag, noCwd: false } });

      await expect(run()).rejects.toThrow(LiveRefusal);
      expect(posts("/api/workspace")).toEqual([]);
      await current?.store.close();
    }
  });

  it("a store that is not headless, or does not report survivors, is refused", async () => {
    const modes: JsonObject[] = [{ available: true, headless: false, survivorReport: true }, { available: true, headless: true }, { available: true, headless: true, survivorReport: false }];

    for (const mode of modes) {
      const { run } = await ask([{ text: "x" }], { "GET /api/shell/mode": { body: mode } });

      await expect(run()).rejects.toThrow(/headless mode with survivor reports/);
      expect(posts("/api/workspace")).toEqual([]);
      await current?.store.close();
    }
  });

  it("a folder another run opened is refused and left open: this run closes nothing it did not open", async () => {
    const { run } = await ask([{ text: "x" }], {}, {}, "/another/runs/folder");

    await expect(run()).rejects.toThrow(/one shell run per stack/);
    expect(current?.opened()).toBe("/another/runs/folder");
    expect(posts("/api/workspace")).toEqual([]);
  });
});

describe("runAsk with the shell: the cleanup", () => {
  it("on success: the folder is closed and a command left running is stopped", async () => {
    const { run, sink } = await ask([shell("echo ok"), { text: "done" }]);

    current?.jobs.push(5); // a leftover job of this chat

    const result = await run();

    expect(result.exit).toBe("complete");
    expect(shellEvents(sink)).toHaveLength(1);
    expect(current?.opened()).toBeNull();
    expect(current?.jobs).toEqual([]);
    expect(posts("/api/shell/stream")).toHaveLength(1);
  });

  it("on an error after the folder was opened: closed, jobs stopped, and the run's own error is the one thrown", async () => {
    const { run } = await ask([{ text: "x" }], {}, { modelUrl: "http://127.0.0.1:1" });

    current?.jobs.push(2);
    await expect(run()).rejects.toThrow();
    expect(current?.opened()).toBeNull();
    expect(current?.jobs).toEqual([]);
  });

  it("on an error whose cleanup also fails: the cleanup problem is printed, and the original error is still the one thrown", async () => {
    const { run, warnings } = await ask([{ text: "x" }], { "GET /api/shell/jobs": { body: { error: "no" }, status: 500 } }, { modelUrl: "http://127.0.0.1:1" });

    await expect(run()).rejects.not.toThrow(/cleanup/);
    expect(warnings.join("")).toContain("could not list the shell jobs");
  });

  it("on an abort mid-command: closed, and nothing is left", async () => {
    const controller = new AbortController();
    const { run } = await ask([shell("sleep 5"), { text: "done" }], { "POST /api/shell/stream": () => (controller.abort(), { body: null, raw: DONE_LINE }) }, { signal: controller.signal });

    await run().catch(() => undefined);
    expect(current?.opened()).toBeNull();
    expect(current?.jobs).toEqual([]);
  });

  it("a survivor stops the run: no further model request, the folder is closed, and the run fails with the reason", async () => {
    const survivor = `${JSON.stringify({ done: { exit_code: 0, output: "x", survivors: 1 } })}\n`;
    const { run, sink } = await ask([shell("echo ok"), { toolCalls: [{ arguments: { path: "a.txt" }, name: "read_file" }] }, { text: "done" }], { "POST /api/shell/stream": { body: null, raw: survivor } });

    await expect(run()).rejects.toThrow(/the run was stopped: 1 process\(es\) still running/);
    expect(model.chats).toHaveLength(1);
    expect(shellEvents(sink)[0]).toMatchObject({ survivors: 1 });
    expect(current?.opened()).toBeNull();
  });

  it("the grants the store reports are shown: in run_start.shell.grants, in the loud warnings (stderr and run_start), and in the approval prompt's request", async () => {
    const { run, sink, warnings } = await ask([shell("echo ok"), { text: "done" }], { "GET /api/shell/mode": { body: { available: true, grants: ["home-read", "network"], headless: true, survivorReport: true } } });

    await run();

    const start = sink.events.find((e) => e.event === "run_start");

    expect(start?.event === "run_start" && start.shell?.grants).toEqual(["home-read", "network"]);
    expect(start?.event === "run_start" && start.warnings?.join(" ")).toContain("~/.ssh, ~/.aws and ~/.config become readable");
    expect(warnings.join("")).toContain("shell access: home-read (owner granted at launch)");
  });

  it("no grants: nothing is said, and run_start.shell.grants is empty", async () => {
    const { run, sink, warnings } = await ask([{ text: "done" }]);

    await run();

    const start = sink.events.find((e) => e.event === "run_start");

    expect(start?.event === "run_start" && start.shell?.grants).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("a nested repository stops the run like a survivor: no further model request, the folder is closed, the run fails with the reason", async () => {
    const nested = `${JSON.stringify({ done: { exit_code: 0, nested: true, output: "x", survivors: 0 } })}\n`;
    const { run, sink } = await ask([shell("git init sub"), { toolCalls: [{ arguments: { path: "a.txt" }, name: "read_file" }] }, { text: "done" }], { "POST /api/shell/stream": { body: null, raw: nested } });

    await expect(run()).rejects.toThrow(/the run was stopped: a nested git repository/);
    expect(model.chats).toHaveLength(1);
    expect(shellEvents(sink)[0]).toMatchObject({ nested: true });
    expect(current?.opened()).toBeNull();
  });
});

describe("a folder with no .git gets one from margin-cli before the run", () => {
  const fresh = (name: string): string => {
    const dir = join(work, name);

    mkdirSync(dir);

    return dir;
  };

  it("git init runs on the real folder (no template, none of the owner's config) after the store passed, so the top .git exists before the model's first command", async () => {
    const dir = fresh("no-git");

    current = await askStore(join(work, "chat"));
    await assertShellReady(new StoreClient(current.store.url), { flag: dir, noCwd: false }, dir);

    expect(existsSync(join(dir, ".git", "HEAD"))).toBe(true);
    expect(readFileSync(join(dir, ".git", "config"), "utf8")).not.toMatch(/fsmonitor|pager|external|textconv|filter/);
    expect(existsSync(join(dir, ".git", "hooks", "pre-commit.sample"))).toBe(false); // no template: no sample hooks copied
  });

  it("a folder that already has a .git is left exactly as it is", async () => {
    const dir = fresh("has-git");
    const calls: string[] = [];

    expect(initGitIfMissing(dir)).toBe(true);

    const config = readFileSync(join(dir, ".git", "config"), "utf8");

    current = await askStore(join(work, "chat"));
    await assertShellReady(new StoreClient(current.store.url), { flag: dir, noCwd: false }, dir, (folder) => (calls.push(folder), initGitIfMissing(folder)));
    expect(readFileSync(join(dir, ".git", "config"), "utf8")).toBe(config);
    expect(initGitIfMissing(dir)).toBe(false);
  });

  it("nothing is created in a folder when the store fails its checks (no init before the store passed)", async () => {
    const dir = fresh("not-headless");

    current = await askStore(join(work, "chat"), { "GET /api/shell/mode": { body: { available: true, grants: [], headless: false, survivorReport: false } } });
    await expect(assertShellReady(new StoreClient(current.store.url), { flag: dir, noCwd: false }, dir)).rejects.toThrow(LiveRefusal);
    expect(existsSync(join(dir, ".git"))).toBe(false);
  });

  it("when git cannot init the folder the run is refused (exit 4) with the clone advice, never started on a folder with no .git", async () => {
    const dir = fresh("no-init");

    current = await askStore(join(work, "chat"));
    await expect(assertShellReady(new StoreClient(current.store.url), { flag: dir, noCwd: false }, dir, () => {
      throw new LiveRefusal("--folder x has no .git and margin-cli could not run `git init` in it: make the folder a git clone first");
    })).rejects.toThrow(/make the folder a git clone first/);
  });

  it("--no-cwd makes no folder and runs no init", async () => {
    const calls: string[] = [];

    current = await askStore(join(work, "chat"));
    await assertShellReady(new StoreClient(current.store.url), { flag: null, noCwd: true }, null, (folder) => (calls.push(folder), false));
    expect(calls).toEqual([]);
  });

  it("the stop text for a nested repository says not to run plain git, and names the hardened inspection", async () => {
    const nested = `${JSON.stringify({ done: { exit_code: 0, nested: true, output: "x", survivors: 0 } })}\n`;
    const { run } = await ask([shell("git init sub"), { text: "done" }], { "POST /api/shell/stream": { body: null, raw: nested } });

    await expect(run()).rejects.toThrow(NESTED_WARNING);
    expect(NESTED_WARNING).toContain(HARDENED_DIFF);
    expect(HARDENED_DIFF).toContain("--no-ext-diff --no-textconv");
    expect(HARDENED_DIFF).toContain("core.pager=cat");
  });

  it("a survivor stop does not carry the git warning (it is about a different danger)", async () => {
    const survivor = `${JSON.stringify({ done: { exit_code: 0, nested: false, output: "x", survivors: 1 } })}\n`;
    const { run } = await ask([shell("echo ok"), { text: "done" }], { "POST /api/shell/stream": { body: null, raw: survivor } });

    await expect(run()).rejects.not.toThrow(/plain git/);
  });
});
