// `ask --tools shell` startup refusals (plan 3.4): each one has its exit code, and nothing that runs a command is sent before it.
import { linkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { toolGroups } from "../../src/tools/refusal.js";
import { fakeStore, type Answer, type FakeStore } from "../helpers/fake-store.js";
import { run } from "../helpers/run.js";

let work: string;
let store: FakeStore | undefined;

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-shell-startup-"));
});

afterAll(() => rmSync(work, { force: true, recursive: true }));

afterEach(async () => {
  await store?.close();
  store = undefined;
});

const TOKEN: Answer = { body: { token: "t" } };
const SENT_TO_RUN = ["/api/shell/stream", "/api/shell/run", "/api/workspace", "/api/folderguard/check", "/v1/chat/completions"];

function folder(name: string): string {
  const path = join(work, name);

  mkdirSync(path, { recursive: true });

  return path;
}

async function ask(args: string[], routes: Record<string, Answer> = {}) {
  store = await fakeStore({ "GET /api/ui-token": TOKEN, ...routes });

  const ran = await run(["ask", "--store", store.url, "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q", "--window", "1000", ...args], { home: join(work, "fake-home"), liveFolders: [join(work, "fake-home", ".margin")] });

  return { ran, seen: store.seen.map((s) => s.path) };
}

describe("--tools shell implies files-write", () => {
  it("--tools shell and --tools v1,files-write,shell mean the same", () => {
    expect(toolGroups("shell")).toEqual({ shell: true, write: true });
    expect(toolGroups("v1,files-write,shell")).toEqual({ shell: true, write: true });
    expect(toolGroups("v1,files-write")).toEqual({ shell: false, write: true });
    expect(toolGroups("v1")).toEqual({ shell: false, write: false });
    expect("refusal" in toolGroups("shell,web")).toBe(true);
  });
});

describe("the folder rules (exit 4, before the model or any command is reached)", () => {
  it("a linked worktree or submodule (.git is a FILE) is refused, and the words say how to clone", async () => {
    const dir = folder("worktree");

    writeFileSync(join(dir, ".git"), "gitdir: /elsewhere/.git/worktrees/x\n");

    const { ran, seen } = await ask(["--tools", "shell", "--folder", dir]);

    expect(ran.code).toBe(4);
    expect(ran.stderr).toContain("git clone --no-hardlinks");
    expect(seen.filter((p) => SENT_TO_RUN.includes(p))).toEqual([]);
  });

  it("a folder inside another repository is refused", async () => {
    const repo = folder("outer");

    mkdirSync(join(repo, ".git"));
    mkdirSync(join(repo, "sub", "deeper"), { recursive: true });

    const { ran } = await ask(["--tools", "shell", "--folder", join(repo, "sub", "deeper")]);

    expect(ran.code).toBe(4);
    expect(ran.stderr).toContain("inside another repository");
  });

  it("a folder with a git repository BELOW its top is refused (the fence protects only the top .git), also when it is a file or a link", async () => {
    const dir = folder("nested-top");

    mkdirSync(join(dir, ".git"));
    mkdirSync(join(dir, "packages", "inner", ".git"), { recursive: true });

    const { ran } = await ask(["--tools", "shell", "--folder", dir]);

    expect(ran.code).toBe(4);
    expect(ran.stderr).toContain("below its top");

    const filed = folder("nested-file");

    mkdirSync(join(filed, "a"));
    writeFileSync(join(filed, "a", ".git"), "gitdir: /x\n");
    expect((await ask(["--tools", "shell", "--folder", filed])).ran.code).toBe(4);
  });

  it("a clone that borrows objects (alternates) is refused", async () => {
    const dir = folder("alternates");

    mkdirSync(join(dir, ".git", "objects", "info"), { recursive: true });
    writeFileSync(join(dir, ".git", "objects", "info", "alternates"), "/elsewhere/objects\n");

    expect((await ask(["--tools", "shell", "--folder", dir])).ran.code).toBe(4);
  });

  it("a clone whose object files are hard-linked to another file is refused", async () => {
    const dir = folder("hardlinked");

    mkdirSync(join(dir, ".git", "objects", "ab"), { recursive: true });
    writeFileSync(join(work, "owner-object"), "x");
    linkSync(join(work, "owner-object"), join(dir, ".git", "objects", "ab", "cdef"));

    const { ran } = await ask(["--tools", "shell", "--folder", dir]);

    expect(ran.code).toBe(4);
    expect(ran.stderr).toContain("hard link");
  });

  it("a file anywhere in the working tree with more than one hard link is refused (not only under .git/objects)", async () => {
    const dir = folder("tree-hardlink");

    mkdirSync(join(dir, "src", "deep"), { recursive: true });
    writeFileSync(join(work, "owner-file"), "x");
    linkSync(join(work, "owner-file"), join(dir, "src", "deep", "shared.txt"));

    const { ran } = await ask(["--tools", "shell", "--folder", dir]);

    expect(ran.code).toBe(4);
    expect(ran.stderr).toContain("more than one hard link");
  });

  it("a folder that is, holds or lies in a live folder is refused (a FAKE live list)", async () => {
    const live = join(work, "fake-home", ".margin");

    mkdirSync(join(live, "inside"), { recursive: true });

    expect((await ask(["--tools", "shell", "--folder", join(live, "inside")])).ran.code).toBe(4);
    expect((await ask(["--tools", "shell", "--folder", join(work, "fake-home")])).ran.code).toBe(4);
  });

  it("a plain folder passes the folder rules and goes on to ask the store about its mode", async () => {
    const dir = folder("plain");
    const { seen } = await ask(["--tools", "shell", "--folder", dir]);

    expect(seen).toContain("/api/shell/mode");
  });
});

describe("the store must say it is in headless shell mode (fail closed: no answer, exit 4)", () => {
  const cases: [string, Answer][] = [
    ["headless false", { body: { available: true, headless: false, survivorReport: true } }],
    ["no fence on this Mac", { body: { available: false, headless: true, survivorReport: true } }],
    ["an old store (404)", { body: { error: "not found" }, status: 404 }],
    ["a store that does not report survivors", { body: { available: true, headless: true } }],
    ["a malformed answer", { body: { headless: "yes" } }],
    ["an error", { body: { error: "x" }, status: 500 }],
  ];

  for (const [why, answer] of cases) {
    it(`${why}: exit 4 and no command route, no workspace, no model request`, async () => {
      const { ran, seen } = await ask(["--tools", "shell", "--folder", folder("plain")], { "GET /api/shell/mode": answer });

      expect(ran.code).toBe(4);
      expect(ran.stderr).toContain("headless");
      expect(seen.filter((p) => SENT_TO_RUN.includes(p))).toEqual([]);
    });
  }

  it("a store that does not answer at all is exit 4 too", async () => {
    store = await fakeStore({ "GET /api/ui-token": TOKEN });
    // the mode route is missing: the fake store answers 404, the same as an old store
    const ran = await run(["ask", "--tools", "shell", "--folder", folder("plain"), "--store", store.url, "--model", "http://127.0.0.1:41001", "--conv", "c", "--question", "q", "--window", "1000"], { home: join(work, "fake-home") });

    expect(ran.code).toBe(4);
  });
});
