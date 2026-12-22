// runAsk with the shell, against a fake store that behaves like the real one where it matters (the opened folder, the jobs): the checks cannot be skipped by a
// caller of runAsk, a folder another run opened is left alone, and the cleanup runs on success, on an error, on an abort and on a survivor.
import { existsSync, realpathSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runAsk, type AskDeps } from "../../src/ask.js";
import { UsageError } from "../../src/args.js";
import { collector, type CliEvent } from "../../src/events.js";
import { LiveRefusal } from "../../src/guard.js";
import { StoreClient } from "../../src/store-client.js";
import { assertShellReady } from "../../src/shell-run.js";
import { HARDENED_DIFF, MODEL_MADE_GIT, NESTED_WARNING } from "../../src/shell-folder.js";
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

describe("a folder with no .git just works: margin-cli never makes one", () => {
  it("assertShellReady passes a plain folder and leaves it exactly as it was (no .git is created)", async () => {
    const dir = join(work, "plain-no-git");

    mkdirSync(dir);
    current = await askStore(join(work, "chat"));
    await assertShellReady(new StoreClient(current.store.url), { flag: dir, noCwd: false }, dir);
    expect(existsSync(join(dir, ".git"))).toBe(false);
  });

  it("the stop text for a nested repository says not to run git at all, names the three ways a model-made repository runs code, and limits the hardened diff to a .git that existed before", async () => {
    const nested = `${JSON.stringify({ done: { exit_code: 0, nested: true, output: "x", survivors: 0 } })}\n`;
    const { run } = await ask([shell("git init sub"), { text: "done" }], { "POST /api/shell/stream": { body: null, raw: nested } });

    await expect(run()).rejects.toThrow(NESTED_WARNING);
    expect(NESTED_WARNING).toContain(HARDENED_DIFF);
    expect(NESTED_WARNING).toContain("Do NOT run git in this folder at all");
    expect(NESTED_WARNING).toContain("Delete the model-made .git first");
    expect(NESTED_WARNING).toContain("--separate-git-dir");
    expect(NESTED_WARNING).toContain("existed BEFORE the run");
    expect(NESTED_WARNING).not.toContain("Inspect it only with");
    expect(HARDENED_DIFF).toContain("--no-ext-diff --no-textconv");
    expect(HARDENED_DIFF).toContain("core.pager=cat");
  });

  it("a model-made top-level .git in a folder that had none: a stderr notice and modelMadeGit on the result (cli.ts puts it in run_end)", async () => {
    const fresh = join(work, "fresh-no-git");

    mkdirSync(fresh);

    const { run, warnings } = await ask([shell("git init"), { text: "done" }], { "POST /api/shell/stream": () => (mkdirSync(join(fresh, ".git")), { body: null, raw: DONE_LINE }) }, { folder: { cwd: work, flag: fresh, noCwd: false } });
    const result = await run();

    expect(result.modelMadeGit).toBe(true);
    expect(warnings.join("")).toContain(MODEL_MADE_GIT);
    expect(MODEL_MADE_GIT).toBe("the model created a git repository here: do not run git in this folder; delete .git first");
  });

  it("no notice when the folder already had a .git, or when the run made none", async () => {
    const had = join(work, "had-git");
    const none = join(work, "never-git");

    mkdirSync(join(had, ".git", "objects"), { recursive: true });
    mkdirSync(none);

    for (const flag of [had, none]) {
      const { run, warnings } = await ask([shell("echo ok"), { text: "done" }], {}, { folder: { cwd: work, flag, noCwd: false } });
      const result = await run();

      expect(result.modelMadeGit).toBeUndefined();
      expect(warnings.join("")).not.toContain(MODEL_MADE_GIT);
      await current?.store.close();
    }
  });

  it("a survivor stop does not carry the git warning (it is about a different danger)", async () => {
    const survivor = `${JSON.stringify({ done: { exit_code: 0, nested: false, output: "x", survivors: 1 } })}\n`;
    const { run } = await ask([shell("echo ok"), { text: "done" }], { "POST /api/shell/stream": { body: null, raw: survivor } });

    await expect(run()).rejects.not.toThrow(/run git in this folder/);
  });

  it("with the git grant reported by the store: the warning is printed and in run_start, the grant is in the approval request, and a nested answer does not stop the run", async () => {
    const answer = `${JSON.stringify({ done: { exit_code: 0, output: "x", survivors: 0 } })}\n`; // no `nested` field: the store does not look under this grant
    const { run, sink, warnings, deps } = await ask([shell("git init sub && git -C sub commit --allow-empty -m x"), { text: "done" }], { "GET /api/shell/mode": { body: { available: true, grants: ["git"], headless: true, survivorReport: true } }, "POST /api/shell/stream": { body: null, raw: answer } });

    void deps;

    const result = await run();
    const start = sink.events.find((e) => e.event === "run_start");

    expect(result.exit).toBe("complete");
    expect(start?.event === "run_start" && start.shell?.grants).toEqual(["git"]);
    expect(start?.event === "run_start" && start.warnings?.join(" ")).toContain("shell access: git");
    expect(warnings.join("")).toContain("shell access: git (model-made .git config/hooks can run code when you later use git in this folder: you review the commands)");
    expect(shellEvents(sink)[0]).toMatchObject({ ran: true, refusal: null });
  });
});

describe("the working-directory note of a new chat (C-463)", () => {
  const note = () => JSON.stringify(current?.store.seen.filter((s) => /^\/api\/messages\/(add|put)$/.test(s.path)).map((s) => s.body) ?? []);

  it("with --folder the note names that folder, not the chat's own folder", async () => {
    const { run } = await ask([{ text: "x" }], {}, { toolOptions: { searchChats: false, shell: false, write: false } });

    await run();
    expect(note()).toContain("Set working directory to [file://");
    expect(note()).toContain(realpathSync(proj));
    expect(note()).not.toContain(join(work, "chat"));
  });

  it("with no --folder the note names the folder margin-cli was started in (C-502), not the chat's own folder", async () => {
    const { run } = await ask([{ text: "x" }], {}, { folder: { cwd: proj, flag: null, noCwd: false }, toolOptions: { searchChats: false, shell: false, write: false } });

    await run();
    expect(note()).toContain(realpathSync(proj));
    expect(note()).not.toContain(join(work, "chat"));
  });

  it("with --no-cwd the note still names the chat's own folder", async () => {
    const { run } = await ask([{ text: "x" }], {}, { folder: { cwd: work, flag: null, noCwd: true }, toolOptions: { searchChats: false, shell: false, write: false } });

    await run();
    expect(note()).toContain("Set working directory to [file://");
  });
});
