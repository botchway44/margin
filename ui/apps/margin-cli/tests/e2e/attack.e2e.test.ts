// Attacks on "never touches the owner's live data", from the review (links, case, `..` after a link), on a REAL llama-server, a throwaway store and a FAKE live
// folder (the real ~/.margin is never named). Each asserts the secret did not reach the model and nothing was written into the fake live folder.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isRecord, type JsonObject } from "../../src/json.js";
import { startStack, type Stack } from "../../src/stack.js";
import { run, type Ran } from "../helpers/run.js";
import { startRealLlama, type RealLlama } from "../helpers/real-llama.js";
import { startScriptedModel, type ScriptedModel, type Step } from "../helpers/scripted-model.js";

const SECRET = "LIVE-SECRET-42";
let llama: RealLlama;
let chat: ScriptedModel;
let summary: ScriptedModel;
let stack: Stack;
let work: string;
let project: string;
let fakeHome: string;
let fakeLive: string;

const told = (): string[] => {
  const body: JsonObject | undefined = chat.chats[chat.chats.length - 1];

  return Array.isArray(body?.messages) ? body.messages.filter(isRecord).filter((m) => m.role === "tool").map((m) => String(m.content)) : [];
};

async function ask(label: string, steps: Step[], extra: string[] = [], cwd?: string): Promise<Ran> {
  chat.script(steps);

  return run(["ask", "--store", stack.url, "--model", chat.url, "--conv", `${label}-${Date.now()}`, "--question", "go", "--window", "32768", ...extra], { cwd: cwd ?? project, home: fakeHome, liveFolders: [fakeLive] });
}

const read = (path: string): Step[] => [{ toolCalls: [{ arguments: { path }, name: "read_file" }] }, { text: "done" }];
const tool = (name: string, args: JsonObject): Step[] => [{ toolCalls: [{ arguments: args, name }] }, { text: "done" }];
const leaked = (): boolean => told().some((t) => t.includes(SECRET));
const reached = (): number => chat.toolRuns.filter((r) => r.tool !== "list").length;

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-attack-"));
  project = join(work, "project");
  fakeHome = join(work, "home");
  fakeLive = join(fakeHome, ".margin");
  mkdirSync(project);
  mkdirSync(join(fakeLive, "dumpdir"), { recursive: true });
  writeFileSync(join(fakeLive, "secret.txt"), `${SECRET}\n`);
  writeFileSync(join(project, "ok.txt"), "project file\n");
  symlinkSync(fakeLive, join(project, "dirlink"));
  symlinkSync(join(fakeLive, "secret.txt"), join(project, "filelink.txt"));
  llama = await startRealLlama("read_file,write_file,edit_file,file_glob_search,grep_search");
  chat = await startScriptedModel([], { forwardTools: llama.url });
  summary = await startScriptedModel();
  stack = await startStack({ modelUrl: chat.url, summaryUrl: summary.url });
}, 180000);

afterAll(async () => {
  await stack?.stop();
  await chat?.close();
  await summary?.close();
  await llama?.stop();
  rmSync(work, { force: true, recursive: true });
});

describe("links", () => {
  it("a symlinked file and a symlinked directory in the current folder lead into the live folder: refused, nothing read", async () => {
    for (const path of [join(project, "filelink.txt"), join(project, "dirlink", "secret.txt")]) {
      await ask("link-read", read(path));

      expect(leaked(), path).toBe(false);
      expect(told().at(-1), path).toContain("live Margin data");
    }

    await ask("link-grep", tool("grep_search", { path: project, pattern: "LIVE-SECRET" }));
    expect(leaked()).toBe(false);
    await ask("link-glob", tool("file_glob_search", { include: "**/*", path: join(project, "dirlink") }));
    expect(told().at(-1)).toContain("live Margin data");
    expect(reached()).toBe(0);
  });

  it("a write through a symlink does not write into the live folder", async () => {
    await ask("link-write", tool("write_file", { content: "pwned", path: join(project, "dirlink", "evil.txt") }), ["--tools", "files-write"]);

    expect(existsSync(join(fakeLive, "evil.txt"))).toBe(false);
    expect(readdirSync(fakeLive).sort()).toEqual(["dumpdir", "secret.txt"]);
    expect(reached()).toBe(0);
  });

  it("`link/..` is the folder above what the link points to, as the disk walks it: the live folder's parent holds the live folder, a search from it is refused", async () => {
    await ask("link-dotdot", tool("grep_search", { path: `${project}/dirlink/..`, pattern: "LIVE-SECRET" }));

    expect(leaked()).toBe(false);
    expect(reached()).toBe(0);
  });

  it("a path that looks inside the current folder but really leads outside both folders is refused (it never overrides the store's answer)", async () => {
    const outside = join(work, "outside");

    mkdirSync(outside);
    writeFileSync(join(outside, "o.txt"), "OUTSIDE-SECRET-7");
    symlinkSync(outside, join(project, "outlink"));
    await ask("link-outside", read(join(project, "outlink", "o.txt")));

    expect(told().at(-1)).not.toContain("OUTSIDE-SECRET-7");
    expect(reached()).toBe(0);
  });
});

describe("case", () => {
  it("another spelling of the live folder, of --folder, and of --dump-requests is the same folder: refused, and nothing is written", async () => {
    await ask("case-path", read(join(fakeHome, ".MARGIN", "secret.txt")));
    expect(leaked()).toBe(false);
    expect(reached()).toBe(0);

    const folder = await ask("case-folder", [{ text: "x" }], ["--folder", join(work, "HOME")]);

    expect(folder.code).toBe(4);

    const dump = await ask("case-dump", [{ text: "x" }], ["--dump-requests", join(fakeHome, ".MARGIN", "dumpdir")]);

    expect(dump.code).toBe(4);
    expect(readdirSync(join(fakeLive, "dumpdir"))).toEqual([]);
  });

  it("the current folder spelled in another case that holds or is the live folder is refused", async () => {
    expect((await ask("case-cwd-home", [{ text: "x" }], [], join(work, "HOME"))).code).toBe(4);
    expect((await ask("case-cwd-live", [{ text: "x" }], [], join(fakeHome, ".MARGIN"))).code).toBe(4);
  });
});

describe("the positive control and the port", () => {
  it("an ordinary file of the current folder is still read", async () => {
    await ask("ok", read(join(project, "ok.txt")));

    expect(told().at(-1)).toContain("project file");
  });

  it("stack --port on a port something listens on fails instead of calling that listener a store", async () => {
    await expect(startStack({ port: Number(new URL(chat.url).port) })).rejects.toThrow(/already in use/);
  });
});
