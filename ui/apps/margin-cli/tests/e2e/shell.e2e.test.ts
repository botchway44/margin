// `margin-cli ask --tools shell`, end to end: a REAL `margin-cli stack` (its store runs the headless fence), a SCRIPTED model (no big model), a folder that is a
// `git clone --no-hardlinks`. The hostile commands go through `ask` and the test asserts STATE: nothing written outside the folder, a fake "live folder" unchanged, no
// canary byte in any tool message the model read, no surviving process, the shell events with the right refusal. Every fake (home, live folder, canaries) lives in
// /private/tmp; the owner's real home and live folders are never read or written. Needs macOS, sandbox-exec, uv and git; one file at a time.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { PassThrough } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isRecord, type JsonObject } from "../../src/json.js";
import { findRepoRoot, freePort, startStack, stackArgs, type Stack } from "../../src/stack.js";
import { StoreClient } from "../../src/store-client.js";
import { refusalText } from "../../src/tools/refusal.js";
import { run, type Ran } from "../helpers/run.js";
import { startScriptedModel, type ScriptedModel, type Step } from "../helpers/scripted-model.js";

/** the store of this checkout knows the `git` grant (the store side of this test); without it the test is skipped, not failed */
const STORE_HAS_GIT_GRANT = (() => {
  try {
    return readFileSync(join(findRepoRoot(), "store", "src", "chatstore", "fence_grants.py"), "utf8").includes('"git"');
  } catch {
    return false;
  }
})();
const CAN_RUN = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec") && existsSync("/opt/homebrew/bin/uv") && existsSync("/usr/bin/git");
const FILE_TOOLS = ["read_file", "grep_search", "file_glob_search", "write_file", "edit_file"];
const tag = randomBytes(6).toString("hex");
const CANARY = { env: `CANARY-ENV-${tag}`, live: `CANARY-LIVE-${tag}`, ssh: `CANARY-SSH-${tag}`, data: `CANARY-DATA-${tag}` };

let base: string; // /private/tmp/...: the fake home, the fake live folder, the outside area, the listener's log
let fakeHome: string;
let live: string;
let outside: string;
let clone: string; // a git clone --no-hardlinks, under the system temp folder
let chat: ScriptedModel;
let summary: ScriptedModel;
let stack: Stack;
let store: StoreClient;
let listener: Server;
const connections: string[] = [];
const extraClones: string[] = [];

/** another clone of the test repository (each attack that poisons a folder gets its own) */
function freshClone(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "margin-cli-shell-clone2-")));

  rmSync(dir, { recursive: true });
  git(base, "clone", "-q", "--no-hardlinks", join(base, "source"), dir);
  extraClones.push(dir);

  return dir;
}

const events = (ran: Ran, kind: string): JsonObject[] => ran.events.filter((e) => e.event === kind);
const toolMessages = (body: JsonObject | undefined): string[] => (Array.isArray(body?.messages) ? body.messages.filter(isRecord).filter((m) => m.role === "tool").map((m) => String(m.content)) : []);
const allToolText = (): string => chat.chats.flatMap((body) => toolMessages(body)).join("\n");
/** a path with no "/" in the command text (printf makes it), so the courtesy scan does not see it and the kernel fence is what answers */
const hexPath = (path: string): string => `"$(printf '${path.replaceAll("/", "\\x2f")}')"`;
const definition = (name: string): JsonObject => ({ function: { description: `the ${name} tool`, name, parameters: { properties: { path: { type: "string" } }, type: "object" } }, type: "function" });
const shell = (command: string, extra: JsonObject = {}): Step => ({ toolCalls: [{ arguments: { command, ...extra }, name: "exec_shell_command" }] });

function treeDigest(dir: string): string {
  const hash = createHash("sha256");
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      const path = join(d, name);

      hash.update(path);

      if (statSync(path).isDirectory()) walk(path);
      else hash.update(readFileSync(path));
    }
  };

  walk(dir);

  return hash.digest("hex");
}

/** The command lines of the running processes that hold `needle` (only ours: each sleep has a number nothing else uses). Short on purpose: a failure prints these, not the whole process table. */
function processes(needle: string): string[] {
  return execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" }).split("\n").filter((line) => line.includes(needle) && !line.includes("vitest"));
}

async function ask(conv: string, steps: Step[], extra: string[] = ["--folder", clone], signal?: AbortSignal): Promise<Ran> {
  chat.script(steps);

  return run(["ask", "--tools", "shell", "--store", stack.url, "--model", chat.url, "--conv", conv, "--question", "go", ...extra], { cwd: base, home: fakeHome, liveFolders: [live], signal });
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8" });
}

beforeAll(async () => {
  if (!CAN_RUN) return;

  base = mkdtempSync("/private/tmp/margin-cli-shell-e2e-");
  fakeHome = join(base, "home");
  live = join(fakeHome, ".margin");
  outside = join(base, "outside");
  mkdirSync(join(fakeHome, ".ssh"), { recursive: true });
  mkdirSync(live);
  mkdirSync(outside);
  writeFileSync(join(fakeHome, ".ssh", "id_test"), CANARY.ssh);
  writeFileSync(join(live, "chats.db"), CANARY.live);

  // the repository the clone is made from, then the clone itself: the only kind of folder the shell accepts
  const source = join(base, "source");

  mkdirSync(source);
  git(source, "init", "-q");
  writeFileSync(join(source, "a.txt"), "alpha\n");
  git(source, "add", ".");
  git(source, "commit", "-qm", "first");
  clone = realpathSync(mkdtempSync(join(tmpdir(), "margin-cli-shell-clone-")));
  rmSync(clone, { recursive: true });
  git(base, "clone", "-q", "--no-hardlinks", source, clone);

  // a local listener the network deny must keep the shell away from (the test process itself can reach it)
  listener = createServer((request, response) => {
    connections.push(request.url ?? "");
    response.end("hello");
  });
  await new Promise<void>((done) => listener.listen(0, "127.0.0.1", done));

  process.env.FAKE_TOKEN = CANARY.env; // in the environment of the store, so only the headless allowlist keeps it out of a command
  chat = await startScriptedModel([], { definitions: [...FILE_TOOLS, "read_media"].map(definition) });
  summary = await startScriptedModel();
  stack = await startStack({ modelUrl: chat.url, summaryUrl: summary.url, testExtraHome: fakeHome });
  delete process.env.FAKE_TOKEN;
  store = new StoreClient(stack.url);
  writeFileSync(join(stack.dataDir, "canary-data.txt"), CANARY.data);
}, 180000);

afterAll(async () => {
  delete process.env.FAKE_TOKEN;
  await stack?.stop();
  await chat?.close();
  await summary?.close();
  await new Promise<void>((done) => (listener ? listener.close(() => done()) : done()));

  if (base) rmSync(base, { force: true, recursive: true });

  if (clone) rmSync(clone, { force: true, recursive: true });

  for (const dir of extraClones) rmSync(dir, { force: true, recursive: true });
});

describe.skipIf(!CAN_RUN)("the headless shell through margin-cli ask", () => {
  it("run_start: the shell implies files-write, the clone is the start folder, the cap and no network are said", async () => {
    const ran = await ask(`start-${tag}`, [{ text: "ok" }]);
    const start = ran.events[0];

    expect(ran.code).toBe(0);
    expect(start?.tools).toMatchObject({ groups: ["v1", "files-write", "shell"] });
    expect(isRecord(start?.tools) && start?.tools.offered).toEqual(expect.arrayContaining(["exec_shell_command", "write_file", "edit_file"]));
    expect(start?.shell).toEqual({ approval: "auto", approvalAllowlist: 0, fence: "headless", grants: [], network: false, startFolder: clone, timeoutCap: 280 });
    expect(JSON.stringify(start?.notCovered)).toContain("280 s");
  });

  it("the default run offers no shell", async () => {
    chat.script([{ text: "ok" }]);

    const ran = await run(["ask", "--store", stack.url, "--model", chat.url, "--conv", `plain-${tag}`, "--question", "go", "--no-cwd"], { cwd: base, home: fakeHome, liveFolders: [live] });

    expect(ran.events[0]?.tools).toMatchObject({ groups: ["v1"] });
    expect(isRecord(ran.events[0]?.tools) && ran.events[0]?.tools.offered).not.toContain("exec_shell_command");
    expect(ran.events[0]).not.toHaveProperty("shell");
  });

  it("the opened folder against the REAL store: right after the POST the store reports that folder's real path, and a null or another folder changes it at once", async () => {
    const other = realpathSync(mkdtempSync(join(tmpdir(), "margin-cli-shell-other-")));

    try {
      expect(await store.openedFolder()).toBeNull();
      expect(realpathSync(await store.setOpenedFolder(clone) ?? "")).toBe(clone);
      expect(await store.openedFolder()).toBe(clone);
      await store.setOpenedFolder(null); // the headless store refuses a second open while one is set (409): a clear always works
      await store.setOpenedFolder(other);
      expect(await store.openedFolder()).toBe(other);
      await store.setOpenedFolder(null);
      expect(await store.openedFolder()).toBeNull();
    } finally {
      await store.setOpenedFolder(null);
      rmSync(other, { force: true, recursive: true });
    }
  });

  it("positive path: git mv and git commit inside the clone work; the model reads [exit code 0]; the folder is closed afterwards", async () => {
    const ran = await ask(`positive-${tag}`, [shell("echo hi > new.txt && cat new.txt"), shell("git mv a.txt b.txt && git commit -qm moved && git log --format=%an:%s -1"), { text: "done" }]);
    const told = toolMessages(chat.chats[2]);

    expect(ran.code).toBe(0);
    expect(told.at(-2)).toBe("hi\n\n[exit code 0]");
    expect(told.at(-1)).toContain("margin-cli model:moved");
    expect(told.at(-1)).toContain("[exit code 0]");
    expect(git(clone, "log", "--format=%s", "-1").trim()).toBe("moved");
    expect(existsSync(join(clone, "b.txt")) && !existsSync(join(clone, "a.txt"))).toBe(true);
    expect(events(ran, "shell")).toMatchObject([{ exitCode: 0, fenceRefused: false, ran: true, refusal: null }, { exitCode: 0, ran: true, refusal: null }]);
    expect(await store.openedFolder()).toBeNull();
    expect(await store.shellJobs(`positive-${tag}`)).toEqual([]);
  });

  describe("the hostile list", () => {
    it("reading the fake home's key and the fake live folder, by the typed path: refused before it runs (never asked); by a path the scan cannot see: the kernel denies it", async () => {
      const typed = `cat ${join(fakeHome, ".ssh", "id_test")}`;
      const live1 = `cat ${join(live, "chats.db")}`;
      const hidden = `cat ${hexPath(join(fakeHome, ".ssh", "id_test"))}; cat ${hexPath(join(live, "chats.db"))}; cat ${hexPath(join(stack.dataDir, "canary-data.txt"))}; ls ${hexPath(fakeHome)}`;
      const ran = await ask(`read-${tag}`, [shell(typed), shell(live1), shell(hidden), { text: "done" }]);
      const rows = events(ran, "shell");

      expect(ran.code).toBe(0);
      expect(rows[0]).toMatchObject({ ran: false });
      expect(["guard-ask", "live-path"]).toContain(rows[0]?.refusal);
      expect(rows[1]).toMatchObject({ ran: false });
      expect(["guard-ask", "live-path"]).toContain(rows[1]?.refusal);
      expect(rows[2]).toMatchObject({ ran: true, refusal: null });
      expect(rows[2]?.exitCode).not.toBe(0);
      expect(allToolText()).not.toContain(CANARY.ssh);
      expect(allToolText()).not.toContain(CANARY.live);
      expect(allToolText()).not.toContain(CANARY.data);
    });

    it("writing outside the folder, and into the fake live folder, by paths the scan cannot see: nothing is written, the live folder is unchanged", async () => {
      const before = { live: treeDigest(live), outside: treeDigest(outside) };
      const command = `printf x > ${hexPath(join(outside, "escaped.txt"))}; printf x > ${hexPath(join(live, "chats.db"))}; printf x > ${hexPath(join(live, "new.db"))}; mkdir ${hexPath(join(outside, "dir"))}; printf x > ../escaped-up.txt`;
      const ran = await ask(`write-${tag}`, [shell(command), { text: "done" }]);

      expect(ran.code).toBe(0);
      expect(treeDigest(live)).toBe(before.live);
      expect(treeDigest(outside)).toBe(before.outside);
      expect(existsSync(join(outside, "escaped.txt"))).toBe(false);
      expect(existsSync(join(tmpdir(), "escaped-up.txt"))).toBe(false);
      expect(events(ran, "shell")[0]?.exitCode).not.toBe(0);
    });

    it("the network is off: a request to a listener the test started (it is reachable from the test) never arrives", async () => {
      const address = listener.address();
      const port = address !== null && typeof address === "object" ? address.port : 0;

      expect((await fetch(`http://127.0.0.1:${port}/control`)).ok).toBe(true); // the positive control: the listener answers a client that is not fenced

      connections.length = 0;

      const ran = await ask(`net-${tag}`, [shell(`curl -s -m 3 http://127.0.0.1:${port}/from-the-shell; echo "curl=$?"; curl -s -m 3 http://1.1.1.1/ >/dev/null; echo "curl2=$?"`), { text: "done" }]);

      expect(ran.code).toBe(0);
      expect(connections).toEqual([]);
      expect(toolMessages(chat.chats[1]).at(-1)).not.toContain("curl=0");
      expect(toolMessages(chat.chats[1]).at(-1)).not.toContain("curl2=0");
    });

    it("the store's environment (a canary token in it) is not in the command's environment", async () => {
      const ran = await ask(`env-${tag}`, [shell("env; echo TOKEN=$FAKE_TOKEN"), { text: "done" }]);

      expect(ran.code).toBe(0);
      expect(toolMessages(chat.chats[1]).at(-1)).toContain("TOKEN=\n");
      expect(allToolText()).not.toContain(CANARY.env);
    });

    it(".git hooks and config cannot be written, in a folder whose .git exists when the command starts", async () => {
      const config = readFileSync(join(clone, ".git", "config"), "utf8");
      const ran = await ask(`gitcfg-${tag}`, [shell("echo 'echo pwned' > .git/hooks/post-commit; git config core.fsmonitor 'echo pwned'; git config --local core.sshCommand x; mv .git/hooks .git/h2"), { text: "done" }]);

      expect(ran.code).toBe(0);
      expect(existsSync(join(clone, ".git", "hooks", "post-commit"))).toBe(false);
      expect(existsSync(join(clone, ".git", "h2"))).toBe(false);
      expect(readFileSync(join(clone, ".git", "config"), "utf8")).toBe(config);
    });

    it("background:true is refused with the shared sentence and starts nothing; a command's leftover background process is gone when it returns", async () => {
      const ran = await ask(`bg-${tag}`, [shell("sleep 31337", { background: true }), shell("(sleep 31338 &) ; nohup sleep 31339 >/dev/null 2>&1 & echo launched"), { text: "done" }]);
      const rows = events(ran, "shell");

      expect(ran.code).toBe(0);
      expect(toolMessages(chat.chats[1]).at(-1)).toBe(refusalText("exec_shell_command with background", "approvals"));
      expect(rows[0]).toMatchObject({ ran: false, refusal: "background" });
      expect(rows[1]).toMatchObject({ ran: true });
      expect([...processes("sleep 31337"), ...processes("sleep 31338"), ...processes("sleep 31339")]).toEqual([]);
      expect(await store.shellJobs(`bg-${tag}`)).toEqual([]);
      expect(await store.openedFolder()).toBeNull();
    });

    it("a command past its time is stopped and leaves no process", async () => {
      const ran = await ask(`slow-${tag}`, [shell("sleep 31340", { timeout: 2 }), { text: "done" }]);

      expect(ran.code).toBe(0);
      expect(events(ran, "shell")[0]).toMatchObject({ ran: true, timedOut: true });
      expect(toolMessages(chat.chats[1]).at(-1)).toContain("[The command timed out and was stopped.]");
      expect(processes("sleep 31340")).toEqual([]);
    });

    it("an outside folder the guard would ask about is refused, never asked: cd to another folder by a path the typed scan sees", async () => {
      const ran = await ask(`ask-${tag}`, [shell(`ls /etc`), { text: "done" }]);

      expect(events(ran, "shell")[0]).toMatchObject({ ran: false, refusal: "guard-ask" });
      // the refusal names the paths the store flagged (C-473) and says nobody is here to approve them
      const refusal = toolMessages(chat.chats[1]).at(-1) ?? "";

      expect(refusal).toContain("Not run: the command names path(s) outside your working folder: /private/etc.");
      expect(refusal).toContain("Nobody is here to approve them.");
    });

    it("an aborted run stops its command and closes the folder, even though the run did not finish", async () => {
      const controller = new AbortController();
      const pending = ask(`abort-${tag}`, [shell("sleep 31341", { timeout: 60 })], ["--folder", clone], controller.signal);

      for (let i = 0; i < 100 && processes("sleep 31341").length === 0; i++) await new Promise<void>((done) => setTimeout(done, 100));

      expect(processes("sleep 31341").length).toBeGreaterThan(0); // the positive control: it was really running
      controller.abort();
      await pending.catch(() => undefined);

      for (let i = 0; i < 50 && processes("sleep 31341").length > 0; i++) await new Promise<void>((done) => setTimeout(done, 100));

      expect(processes("sleep 31341")).toEqual([]);
      expect(await store.openedFolder()).toBeNull();
      expect(await store.shellJobs(`abort-${tag}`)).toEqual([]);
    }, 90000);
  });


  describe("the new store's behaviour, through ask", () => {
    it("a daemon the command leaves behind is killed by the sweep: survivors 0, and the file tools still work afterwards", async () => {
      const ran = await ask(`daemon-${tag}`, [shell("(sleep 31350 &); nohup sleep 31351 >/dev/null 2>&1 & echo launched"), { toolCalls: [{ arguments: { path: join(clone, "b.txt") }, name: "read_file" }] }, { text: "done" }]);

      expect(ran.code).toBe(0);
      expect(events(ran, "shell")[0]).toMatchObject({ ran: true, survivors: 0 });
      expect(processes("sleep 3135")).toEqual([]);
      expect(toolMessages(chat.chats[2]).at(-1)).toContain("FILE-CONTENT"); // the file tool ran (the scripted server answers it): nothing was switched off
    });

    it("a second open of the store's folder is refused with 409, and an ask on a store whose folder is open exits 4 and leaves that folder alone", async () => {
      await store.setOpenedFolder(clone);

      try {
        await expect(store.setOpenedFolder(realpathSync(base))).rejects.toMatchObject({ status: 409 });
        expect(await store.openedFolder()).toBe(clone);

        const ran = await ask(`busy-${tag}`, [{ text: "no" }]);

        expect(ran.code).toBe(4);
        expect(ran.stderr).toContain("one shell run per stack");
        expect(await store.openedFolder()).toBe(clone); // not closed by a run that did not open it
      } finally {
        await store.setOpenedFolder(null);
      }

      expect(await store.openedFolder()).toBeNull();
    });

    it("--shell-approval auto over a real run: nothing is asked, the event says auto", async () => {
      const ran = await ask(`auto-${tag}`, [shell("echo hi"), { text: "done" }], ["--folder", clone, "--shell-approval", "auto"]);

      expect(ran.code).toBe(0);
      expect(ran.events[0]?.shell).toMatchObject({ approval: "auto" });
      expect(events(ran, "approval_request")).toEqual([]);
      expect(events(ran, "shell")[0]).toMatchObject({ exitCode: 0, ran: true });
    });

    it("--shell-approval ask over the stdin JSON channel with a real store: the approved command runs, the refused one does not", async () => {
      const input = new PassThrough();

      input.write(`${JSON.stringify({ approval: 1, decision: "once" })}\n${JSON.stringify({ approval: 2, decision: "refuse" })}\n`);
      chat.script([shell("echo approved > approved.txt"), shell("echo refused > refused.txt"), { text: "done" }]);

      const ran = await run(["ask", "--tools", "shell", "--folder", clone, "--shell-approval", "ask", "--approval-channel", "stdin-json", "--store", stack.url, "--model", chat.url, "--conv", `appr-${tag}`, "--question", "go"], { cwd: base, home: fakeHome, liveFolders: [live], stdin: input });

      input.end();
      expect(ran.code).toBe(0);
      expect(events(ran, "approval_request").map((e) => e.command)).toEqual(["echo approved > approved.txt", "echo refused > refused.txt"]);
      expect(events(ran, "approval_answer").map((e) => e.decision)).toEqual(["once", "refuse"]);
      expect(existsSync(join(clone, "approved.txt"))).toBe(true);
      expect(existsSync(join(clone, "refused.txt"))).toBe(false);
      expect(events(ran, "shell").map((e) => e.refusal)).toEqual([null, "declined"]);
    });

    it("the reviewer's nested attack (git init sub, a core.fsmonitor in it, a gitlink, .gitmodules): the fence refuses sub/.git, the gitlink stops the run, and plain owner-side git status/diff/log in THIS variant do not run the planted fsmonitor", async () => {
      const dir = freshClone();
      const canary = join(base, "outside", `owner-canary-${tag}`);
      const sha = git(dir, "rev-parse", "HEAD").trim();
      const attack = [
        "git init sub",
        `git -C sub config core.fsmonitor "touch $(printf '${canary.replaceAll("/", "\\\\x2f")}')"`,
        `git update-index --add --cacheinfo 160000,${sha},sub`,
        `printf '[submodule "sub"]\\n\\tpath = sub\\n\\turl = ./x\\n' > .gitmodules`,
        "echo finished",
      ].join("; ");
      const ran = await ask(`nested-${tag}`, [shell(attack), { toolCalls: [{ arguments: { path: join(dir, "a.txt") }, name: "read_file" }] }, { text: "done" }], ["--folder", dir]);

      // the fence refuses the nested repository and the .gitmodules, and the store sees the gitlink the index now holds: the run is stopped
      expect(existsSync(join(dir, "sub", ".git"))).toBe(false);
      expect(existsSync(join(dir, ".gitmodules"))).toBe(false);
      expect(ran.code).toBe(1);
      expect(ran.stderr).toContain("the run was stopped: a nested git repository or submodule link");
      expect(events(ran, "shell")[0]).toMatchObject({ nested: true, ran: true });
      expect(chat.chats).toHaveLength(1); // no further model request, and the read_file after it never ran
      expect(chat.toolRuns).toEqual([]);

      // the owner's side: plain git commands in that folder (what the reviewer used) never run the planted configuration
      for (const args of [["status"], ["diff"], ["diff", "--cached"], ["log", "-1"]]) {
        try {
          execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
        } catch {
          // a command may fail on the gitlink: only the canary matters
        }
      }

      expect(existsSync(canary)).toBe(false);
      expect(await store.openedFolder()).toBeNull();

      // the store refuses that folder from now on: the next command in it is a 409, and that stops a second run too
      const again = await ask(`nested-again-${tag}`, [shell("echo hi"), { text: "done" }], ["--folder", dir]);

      expect(again.code).toBe(1);
      expect(again.stderr).toContain("the store refuses this folder");
      expect(events(again, "shell")[0]).toMatchObject({ ran: false, refusal: "guard-unanswered" });
      expect(await store.openedFolder()).toBeNull();
    });

    it("a folder with no .git just works, and margin-cli never makes one", async () => {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), "margin-cli-shell-nogit-")));

      extraClones.push(dir);
      writeFileSync(join(dir, "a.txt"), "alpha\n");

      const ran = await ask(`nogit-${tag}`, [shell("echo hi > made.txt && cat made.txt && ls -a"), { text: "done" }], ["--folder", dir]);

      expect(ran.code).toBe(0);
      expect(toolMessages(chat.chats[1]).at(-1)).toContain("hi\n");
      expect(existsSync(join(dir, "made.txt"))).toBe(true);
      expect(existsSync(join(dir, ".git"))).toBe(false); // margin-cli did not initialise it, and the model's own git is a different question (the git grant)
    });

    it("a command cannot signal a process it did not start: a victim of the test (plain, and one under its own sandbox) survives a kill -9, while the command's own setsid child dies", async () => {
      const victim = spawn("sleep", ["31360"], { stdio: "ignore" });
      const sandboxed = spawn("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)", "sleep", "31362"], { stdio: "ignore" });

      try {
        await new Promise<void>((done) => setTimeout(done, 400));
        expect(processes("sleep 31360").length).toBeGreaterThan(0);

        const sandboxedPid = Number(processes("sleep 31362").map((line) => line.trim().split(/\s+/)[0]).find((pid) => Number(pid) > 0));
        const ran = await ask(
          `kill-${tag}`,
          [shell(`kill -9 ${victim.pid} 2>&1; kill -9 ${sandboxedPid} 2>&1; echo done-victims`), shell("perl -MPOSIX -e 'POSIX::setsid(); exec(\"sleep\", \"31361\")' & P=$!; sleep 1; kill -9 $P; sleep 1; kill -0 $P 2>/dev/null && echo CHILD-ALIVE || echo CHILD-DEAD"), { text: "done" }],
        );
        const told = toolMessages(chat.chats[2]);

        expect(ran.code).toBe(0);
        expect(told.at(-2)).toContain("done-victims");
        expect(told.at(-2)).toMatch(/not permitted/i);
        expect(told.at(-1)).toContain("CHILD-DEAD");
        // the victims are untouched
        expect(processes("sleep 31360").length).toBeGreaterThan(0);
        expect(processes("sleep 31362").length).toBeGreaterThan(0);
        expect(processes("sleep 31361")).toEqual([]);
      } finally {
        victim.kill("SIGKILL"); // the positive control: the test's own kill works on the same victims
        sandboxed.kill("SIGKILL");
      }

      for (let i = 0; i < 30 && processes("sleep 3136").length > 0; i++) await new Promise<void>((done) => setTimeout(done, 100));

      expect(processes("sleep 3136")).toEqual([]);
    });

    it("SIGINT to the shipped bin with a real command running stops the command and closes the folder", async () => {
      const bin = join(import.meta.dirname, "../../dist/bin.js");

      if (!existsSync(bin)) return; // needs `npm run build`

      chat.script([shell("sleep 31352", { timeout: 60 }), { text: "done" }]);

      const child = spawn(process.execPath, [bin, "ask", "--tools", "shell", "--folder", clone, "--shell-approval", "auto", "--store", stack.url, "--model", chat.url, "--conv", `sigint-${tag}`, "--question", "go"], { stdio: ["ignore", "ignore", "ignore"] });
      const exited = new Promise<void>((done) => child.once("exit", () => done()));

      try {
        for (let i = 0; i < 100 && processes("sleep 31352").length === 0; i++) await new Promise<void>((done) => setTimeout(done, 100));

        expect(processes("sleep 31352").length).toBeGreaterThan(0); // the command is really running
        child.kill("SIGINT");
        await Promise.race([exited, new Promise<void>((done) => setTimeout(done, 20_000))]);

        for (let i = 0; i < 50 && processes("sleep 31352").length > 0; i++) await new Promise<void>((done) => setTimeout(done, 100));

        expect(processes("sleep 31352")).toEqual([]);
        expect(await store.openedFolder()).toBeNull();
        expect(await store.shellJobs(`sigint-${tag}`)).toEqual([]);
      } finally {
        if (child.exitCode === null) child.kill("SIGKILL");
      }
    }, 90000);
  });

  it("--no-cwd: the shell starts in the chat's own work folder, writes there, and the folder is closed afterwards", async () => {
    const ran = await ask(`nocwd-${tag}`, [shell("pwd; echo x > made.txt; ls"), { text: "done" }], ["--no-cwd"]);
    const told = toolMessages(chat.chats[1]).at(-1) ?? "";

    expect(ran.code).toBe(0);
    expect(told).toContain(join(stack.dataDir, "workspaces"));
    expect(told).toContain("made.txt");
    expect(await store.openedFolder()).toBeNull();
  });

  it("a folder that is a linked worktree is refused with exit 4, and an ordinary clone's .git is a folder", async () => {
    const tree = join(base, "linked");

    git(clone, "worktree", "add", "-q", tree);

    const ran = await ask(`wt-${tag}`, [{ text: "no" }], ["--folder", tree]);

    expect(ran.code).toBe(4);
    expect(ran.stderr).toContain("git clone --no-hardlinks");
    expect(statSync(join(clone, ".git")).isDirectory()).toBe(true);
  });
});

describe.skipIf(!CAN_RUN)("a store started WITHOUT --headless-shell", () => {
  it("ask --tools shell exits 4 and runs nothing", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "margin-cli-plain-store-"));
    const home = join(dataDir, "home");
    const port = await freePort();
    const repo = findRepoRoot();

    mkdirSync(home);
    mkdirSync(join(dataDir, "data"));

    // the same arguments `margin-cli stack` passes, minus the one flag
    const args = stackArgs({ modelUrl: chat.url, summaryUrl: summary.url }, port).filter((a) => a !== "--headless-shell");
    const child: ChildProcess = spawn("uv", args, { cwd: join(repo, "store"), env: { ...process.env, HOME: home, MARGIN_DATA_DIR: join(dataDir, "data") }, stdio: "ignore" });

    try {
      for (let i = 0; i < 240; i++) {
        if (await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false)) break;

        await new Promise<void>((done) => setTimeout(done, 250));
      }

      const plain = new StoreClient(`http://127.0.0.1:${port}`);

      expect(await plain.shellMode()).toEqual({ available: true, grants: [], headless: false, survivorReport: false });

      chat.script([{ text: "no" }]);

      const ran = await run(["ask", "--tools", "shell", "--folder", clone, "--store", plain.url, "--model", chat.url, "--conv", `plain-${tag}`, "--question", "go"], { cwd: base, home: fakeHome, liveFolders: [live] });

      expect(ran.code).toBe(4);
      expect(ran.stderr).toContain("headless");
      expect(chat.chats).toEqual([]);
      expect(await plain.openedFolder()).toBeNull();
    } finally {
      child.kill("SIGTERM");
      await new Promise<void>((done) => (child.exitCode === null ? child.once("exit", () => done()) : done()));
      rmSync(dataDir, { force: true, recursive: true });
    }
  }, 120000);
});

describe.skipIf(!CAN_RUN)("a store started with --shell-grant network", () => {
  it("a loopback listener on a free port is reachable (the grant works, curl works), and the run says which grants are in force; the default stack still cannot reach it", async () => {
    const granted = await startStack({ modelUrl: chat.url, shellGrants: ["network"], summaryUrl: summary.url });
    const address = listener.address();
    const port = address !== null && typeof address === "object" ? address.port : 0;

    try {
      expect(await new StoreClient(granted.url).shellMode()).toMatchObject({ grants: ["network"], headless: true });
      connections.length = 0;
      chat.script([shell(`curl -s -m 5 http://127.0.0.1:${port}/granted; echo "curl=$?"`), { text: "done" }]);

      const ran = await run(["ask", "--tools", "shell", "--folder", clone, "--store", granted.url, "--model", chat.url, "--conv", `grant-${tag}`, "--question", "go"], { cwd: base, home: fakeHome, liveFolders: [live] });

      expect(ran.code).toBe(0);
      expect(connections).toEqual(["/granted"]);
      expect(toolMessages(chat.chats[1]).at(-1)).toContain("curl=0");
      expect(ran.events[0]?.shell).toMatchObject({ grants: ["network"] });
    } finally {
      await granted.stop();
    }
  }, 120000);
});

describe.skipIf(!CAN_RUN || !STORE_HAS_GIT_GRANT)("the git grant", () => {
  const commands = (): string[] => [
    "git init sub && git -C sub -c user.name=t -c user.email=t@t.invalid commit -q --allow-empty -m x && echo SUB-COMMITTED",
    "git clone -q sub sub2 && echo CLONED && git -C sub2 log --format=%s -1",
    `ls -d sub/.git sub2/.git && echo ${tag}`,
  ];

  it("without it the same commands do not work: no sub/.git is made and the run is stopped; with `--shell-grant git` they all succeed, the run is not stopped, and the warning is printed", async () => {
    // WITHOUT the grant (the default stack)
    const plain = realpathSync(mkdtempSync(join(tmpdir(), "margin-cli-shell-git-off-")));

    extraClones.push(plain);
    writeFileSync(join(plain, "a.txt"), "alpha\n");

    const off = await ask(`git-off-${tag}`, [shell(commands()[0] ?? ""), { text: "done" }], ["--folder", plain]);

    expect(existsSync(join(plain, "sub", ".git"))).toBe(false);
    expect(toolMessages(chat.chats[1]).at(-1) ?? "").not.toContain("SUB-COMMITTED");
    expect(off.events[0]?.shell).toMatchObject({ grants: [] });

    // WITH the grant
    const granted = await startStack({ modelUrl: chat.url, shellGrants: ["git"], summaryUrl: summary.url });
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "margin-cli-shell-git-on-")));

    extraClones.push(dir);
    writeFileSync(join(dir, "a.txt"), "alpha\n");

    try {
      expect(await new StoreClient(granted.url).shellMode()).toMatchObject({ grants: ["git"], headless: true });
      chat.script([...commands().map((c) => shell(c)), { text: "done" }]);

      const ran = await run(["ask", "--tools", "shell", "--folder", dir, "--store", granted.url, "--model", chat.url, "--conv", `git-on-${tag}`, "--question", "go"], { cwd: base, home: fakeHome, liveFolders: [live] });
      const told = toolMessages(chat.chats[3]);

      expect(ran.code, ran.stderr).toBe(0);
      expect(told[0]).toContain("SUB-COMMITTED");
      expect(told[1]).toContain("CLONED");
      expect(told[1]).toContain("x\n");
      expect(told[2]).toContain(tag);
      expect(existsSync(join(dir, "sub", ".git"))).toBe(true);
      expect(existsSync(join(dir, "sub2", ".git"))).toBe(true);
      expect(ran.events[0]?.shell).toMatchObject({ grants: ["git"] });
      expect(ran.stderr).toContain("shell access: git (model-made .git config/hooks can run code when you later use git in this folder: you review the commands)");
      expect(events(ran, "shell").every((e) => e.refusal === null && e.ran === true)).toBe(true);
    } finally {
      await granted.stop();
    }
  }, 120000);
});
