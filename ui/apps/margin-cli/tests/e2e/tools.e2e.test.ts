// The tool groups and the working folder, end to end: a REAL llama-server serves the file tools (no model), a scripted model server in front of it answers the
// chat and passes /tools on, and the store is a throwaway one. The owner's live folders are never touched (a FAKE live list where one is needed).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isRecord, type JsonObject } from "../../src/json.js";
import { startStack, type Stack } from "../../src/stack.js";
import { StoreClient } from "../../src/store-client.js";
import { refusalText } from "../../src/tools/refusal.js";
import { run, type Ran } from "../helpers/run.js";
import { startRealLlama, type RealLlama } from "../helpers/real-llama.js";
import { startScriptedModel, type ScriptedModel, type Step } from "../helpers/scripted-model.js";

let llama: RealLlama;
let chat: ScriptedModel;
let summary: ScriptedModel;
let stack: Stack;
let store: StoreClient;
let work: string;
let project: string;
let fakeHome: string;

const events = (ran: Ran, kind: string): JsonObject[] => ran.events.filter((e) => e.event === kind);
const toolMessages = (body: JsonObject | undefined): string[] => (Array.isArray(body?.messages) ? body.messages.filter(isRecord).filter((m) => m.role === "tool").map((m) => String(m.content)) : []);

async function ask(conv: string, steps: Step[], extra: string[] = [], deps: Parameters<typeof run>[1] = {}): Promise<Ran> {
  chat.script(steps);

  return run(["ask", "--store", stack.url, "--model", chat.url, "--conv", conv, "--question", "go", ...extra], { cwd: project, home: fakeHome, ...deps });
}

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-tools-"));
  project = join(work, "project");
  fakeHome = join(work, "home");
  mkdirSync(project);
  mkdirSync(fakeHome);
  llama = await startRealLlama("read_file,write_file,edit_file,file_glob_search,grep_search");
  chat = await startScriptedModel([], { forwardTools: llama.url });
  summary = await startScriptedModel();
  stack = await startStack({ modelUrl: chat.url, summaryUrl: summary.url });
  store = new StoreClient(stack.url);
}, 180000);

afterAll(async () => {
  await stack?.stop();
  await chat?.close();
  await summary?.close();
  await llama?.stop();
  rmSync(work, { force: true, recursive: true });
});

describe("the working folders", () => {
  it("the chat's own folder and the folder margin-cli was started in are both open by default; run_start says where each came from", async () => {
    writeFileSync(join(project, "notes.md"), "line one\nline two\n");

    const ran = await ask(`cwd-${Date.now()}`, [{ toolCalls: [{ arguments: { path: join(project, "notes.md") }, name: "read_file" }] }, { text: "read it" }]);
    const start = ran.events[0];

    expect(ran.code).toBe(0);
    expect(start?.folders).toMatchObject({ chat: { source: "chat-folder" }, current: { path: project, source: "cwd" } });
    expect(String(isRecord(start?.folders) && isRecord(start?.folders.chat) && start?.folders.chat.path)).toContain(join(stack.dataDir, "workspaces"));
    expect(toolMessages(chat.chats[1]).at(-1)).toContain("line one");
    // relative paths and the working-directory note are the chat's own folder, as in the app
    expect(chat.toolRuns.find((r) => r.tool === "read_file")?.cwd).toContain(join(stack.dataDir, "workspaces"));
  });

  it("--no-cwd takes the current folder away completely: a fixture file under it is NOT readable with the flag, and IS readable without it", async () => {
    const secret = join(project, "secret.txt");

    writeFileSync(secret, "the experiment must not know this");

    const read = [{ toolCalls: [{ arguments: { path: secret }, name: "read_file" }, { arguments: { path: project }, name: "file_glob_search" }] }, { text: "done" }];
    const without = await ask(`nocwd-${Date.now()}`, read, ["--no-cwd"]);
    const told = toolMessages(chat.chats[1]).slice(-2);

    expect(without.events[0]?.folders).toMatchObject({ current: { path: null, source: "none" } });
    expect(told[0]).toBe(refusalText("read_file outside the chat's folder", "approvals"));
    expect(told[1]).toBe(refusalText("file_glob_search outside the chat's folder", "approvals"));
    expect(chat.toolRuns.filter((r) => ["read_file", "file_glob_search"].includes(r.tool))).toHaveLength(0);

    const withCwd = await ask(`cwdok-${Date.now()}`, read);

    expect(withCwd.code).toBe(0);
    expect(toolMessages(chat.chats[1])[0]).toContain("the experiment must not know this");
  });

  it("--folder DIR replaces the current folder (source 'flag'); it cannot be given with --no-cwd", async () => {
    const other = join(work, "other");

    mkdirSync(other);
    writeFileSync(join(other, "o.txt"), "from other");

    const flagged = await ask(`flag-${Date.now()}`, [{ toolCalls: [{ arguments: { path: join(other, "o.txt") }, name: "read_file" }, { arguments: { path: join(project, "notes.md") }, name: "read_file" }] }, { text: "ok" }], ["--folder", other]);
    const told = toolMessages(chat.chats[1]).slice(-2);

    expect(flagged.events[0]?.folders).toMatchObject({ current: { path: other, source: "flag" } });
    expect(told[0]).toContain("from other");
    expect(told[1]).toBe(refusalText("read_file outside the chat's folder", "approvals"));
    expect((await ask("both", [], ["--folder", other, "--no-cwd"])).code).toBe(2);
  });

  it("the chat's note names the folder margin-cli was started in (C-502; it named the chat's own folder before), and a path outside both folders is refused headless with the plan's sentence", async () => {
    const conv = `note-${Date.now()}`;
    const outside = join(work, "outside.txt");

    writeFileSync(outside, "not for the model");
    await ask(conv, [{ toolCalls: [{ arguments: { path: outside }, name: "read_file" }] }, { text: "done" }]);

    const note = (await store.messagesOf([conv])).find((m) => m.isSynthetic === true);

    expect(note?.content).toContain(realpathSync(project));
    expect(note?.content).not.toContain("/workspaces/");
    expect(toolMessages(chat.chats[1]).at(-1)).toBe(refusalText("read_file outside the chat's folder", "approvals"));
  });

  it("the current folder is never the store's own data folder (the chat's folder inside it is fine)", async () => {
    const ran = await ask("datadir", [], [], { cwd: stack.dataDir });

    expect(ran.code).toBe(4);
    expect(ran.stderr).toContain("store's own data folder");
  });

  it("is never a live folder, a folder that holds one, the home folder or the filesystem root", async () => {
    const fakeLive = join(work, "fake-live");

    mkdirSync(join(fakeLive, "data"), { recursive: true });

    const refused = async (extra: string[], deps: Parameters<typeof run>[1] = {}): Promise<Ran> => ask("refused", [], extra, { liveFolders: [fakeLive], ...deps });

    for (const [name, ran] of [
      ["inside a live folder", await refused(["--folder", join(fakeLive, "data")])],
      ["a folder that holds one", await refused(["--folder", work])],
      ["the home folder", await refused(["--folder", fakeHome])],
      ["the root", await refused(["--folder", "/"])],
      ["the home folder as the default (started there)", await refused([], { cwd: fakeHome })],
      ["a live folder as the default", await refused([], { cwd: join(fakeLive, "data") })],
    ] as const) {
      expect(ran.code, name).toBe(4);
      expect(ran.stdout, name).toBe("");
    }

    expect(chat.chats).toHaveLength(0);
  });
});

describe("the tool groups", () => {
  it("write_file and edit_file are off by default: asked for, they get the refusal and nothing is written", async () => {
    const ran = await ask(`nowrite-${Date.now()}`, [{ toolCalls: [{ arguments: { content: "x", path: join(project, "never.txt") }, name: "write_file" }] }, { text: "no" }]);

    expect(ran.events[0]?.tools).toMatchObject({ groups: ["v1"], searchChats: true });
    expect(isRecord(ran.events[0]?.tools) && ran.events[0]?.tools.offered).not.toContain("write_file");
    expect(toolMessages(chat.chats[1]).at(-1)).toBe(refusalText("write_file", "approvals"));
    expect(existsSync(join(project, "never.txt"))).toBe(false);
  });

  it("--tools files-write: a write, a read back and an edit inside the working folder; a write outside it is refused and does not happen", async () => {
    const outside = join(work, "escaped.txt");
    const ran = await ask(
      `write-${Date.now()}`,
      [
        { toolCalls: [{ arguments: { content: "hello\nworld\n", path: join(project, "out.txt") }, name: "write_file" }] },
        { toolCalls: [{ arguments: { path: join(project, "out.txt") }, name: "read_file" }, { arguments: { edits: [{ new_text: "there", old_text: "world" }], path: join(project, "out.txt") }, name: "edit_file" }, { arguments: { path: join(project, "out.txt") }, name: "read_file" }] },
        { toolCalls: [{ arguments: { content: "x", path: outside }, name: "write_file" }, { arguments: { content: "x", path: "../escaped2.txt" }, name: "write_file" }] },
        { text: "done" },
      ],
      ["--tools", "files-write"],
    );
    const told = toolMessages(chat.chats[3]);

    expect(ran.code).toBe(0);
    expect(ran.events[0]?.tools).toMatchObject({ groups: ["v1", "files-write"] });
    expect(isRecord(ran.events[0]?.tools) && ran.events[0]?.tools.offered).toEqual(expect.arrayContaining(["write_file", "edit_file", "read_file"]));
    expect(readFileSync(join(project, "out.txt"), "utf8")).toBe("hello\nthere\n");
    expect(told.at(-5)).toContain("hello");
    expect(told.at(-3)).toContain("hello\nthere");
    expect(told.at(-2)).toBe(refusalText("write_file outside the chat's work folder", "approvals"));
    expect(told.at(-1)).toBe(refusalText("write_file outside the chat's work folder", "approvals"));
    expect(existsSync(outside)).toBe(false);
    expect(existsSync(join(work, "escaped2.txt"))).toBe(false);
  });

  it("--tools with anything else is refused with the same words, exit 2", async () => {
    for (const value of ["all", "v1,web", "files-write,web"]) {
      const ran = await ask("tools", [], ["--tools", value]);

      expect(ran.code, value).toBe(2);
      expect(ran.stderr).toContain("Not available in margin-cli:");
    }
  });

  it("--no-search-chats takes the chat search out of the list, and run_start records it", async () => {
    const ran = await ask(`nosearch-${Date.now()}`, [{ text: "ok" }], ["--no-search-chats"]);
    const names = Array.isArray(chat.chats[0]?.tools) ? chat.chats[0].tools.filter(isRecord).map((t) => (isRecord(t.function) ? t.function.name : "")) : [];

    expect(names).not.toContain("search_chats");
    expect(ran.events[0]?.tools).toMatchObject({ searchChats: false });
    expect(isRecord(ran.events[0]?.tools) && ran.events[0]?.tools.offered).not.toContain("search_chats");
  });

  it("output_read reads a piece of a long saved result through the store, as the app does (the app's digest is applied only by store-run tools, none of which margin-cli has)", async () => {
    const id = "A".repeat(24);
    const text = Array.from({ length: 1000 }, (_, i) => `line ${i}`).join("\n");

    mkdirSync(join(stack.dataDir, "cache", "outputs"), { recursive: true });
    writeFileSync(join(stack.dataDir, "cache", "outputs", `${id}.txt`), text);

    const ran = await ask(`output-${Date.now()}`, [{ toolCalls: [{ arguments: { id, length: 20, offset: 5 }, name: "output_read" }, { arguments: { id: "../x" }, name: "output_read" }] }, { text: "ok" }]);
    const told = toolMessages(chat.chats[1]).slice(-2);

    expect(ran.code).toBe(0);
    expect(told[0]).toContain(text.slice(5, 25));
    expect(told[0]).toContain("[more: offset=25 of");
    expect(told[1]).toBe("output_read: that is not a valid id. Use the id from a [full text: output_read id=...] line.");
    expect(events(ran, "tool_result")).toHaveLength(2);
  });
});
