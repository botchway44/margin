// C-503 S3 end to end: a project with a start folder and two attached folders (one `always`, one `ask`), a REAL store, a SCRIPTED model. The file tools reach the
// `always` folder with no question (reads and writes), and the `ask` folder is asked about in the terminal: approved it is used, denied it is not, and with nobody to ask
// the model is told so. State is asserted (what ran at the tool server, what is on disk, which events were sent), never the model's wording.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isRecord, type JsonObject } from "../../src/json.js";
import { startStack, type Stack } from "../../src/stack.js";
import { StoreClient } from "../../src/store-client.js";
import { run, type Ran } from "../helpers/run.js";
import { startScriptedModel, type ScriptedModel, type Step } from "../helpers/scripted-model.js";

const CAN_RUN = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec") && existsSync("/opt/homebrew/bin/uv") && existsSync("/usr/bin/git");
const FILE_TOOLS = ["read_file", "grep_search", "file_glob_search", "write_file", "edit_file"];
const tag = randomBytes(4).toString("hex");

let base: string;
let home: string;
let harbor: string;
let harborClone: string;
let tide: string;
let old: string;
let chat: ScriptedModel;
let summary: ScriptedModel;
let stack: Stack;
let store: StoreClient;

const events = (ran: Ran, kind: string): JsonObject[] => ran.events.filter((e) => e.event === kind);
const toolMessages = (body: JsonObject | undefined): string[] => (Array.isArray(body?.messages) ? body.messages.filter(isRecord).filter((m) => m.role === "tool").map((m) => String(m.content)) : []);
const definition = (name: string): JsonObject => ({ function: { description: `the ${name} tool`, name, parameters: { properties: { path: { type: "string" } }, type: "object" } }, type: "function" });
const read = (path: string): Step => ({ toolCalls: [{ arguments: { path }, name: "read_file" }] });
const ranAt = (path: string): boolean => chat.toolRuns.some((r) => JSON.stringify(r.params).includes(path));
const git = (cwd: string, ...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], { cwd, encoding: "utf8" });

async function ask(conv: string, steps: Step[], extra: string[]): Promise<Ran> {
  chat.script(steps);

  return run(["ask", "--store", stack.url, "--model", chat.url, "--conv", `${conv}-${tag}`, "--question", "go", "--workspace", `proj-${tag}`, ...extra], { cwd: base, home });
}

beforeAll(async () => {
  if (!CAN_RUN) return;

  base = realpathSync(mkdtempSync(join(tmpdir(), "margin-cli-folders-e2e-")));
  home = join(base, "home");
  harbor = join(base, "harbor-tracker");
  tide = join(base, "tide-api");
  old = join(base, "old-harbor");
  harborClone = join(base, "harbor-clone");

  for (const dir of [home, harbor, tide, old]) mkdirSync(dir);

  writeFileSync(join(tide, "NOTES.md"), "tide notes\n");
  writeFileSync(join(old, "TODO.md"), "old todo\n");
  writeFileSync(join(harbor, "a.txt"), "harbor\n");
  git(harbor, "init", "-q");
  git(harbor, "add", ".");
  git(harbor, "commit", "-qm", "first");
  git(base, "clone", "-q", "--no-hardlinks", harbor, harborClone);

  chat = await startScriptedModel([], { definitions: FILE_TOOLS.map(definition) });
  summary = await startScriptedModel();
  stack = await startStack({ modelUrl: chat.url, summaryUrl: summary.url, testExtraHome: home });
  store = new StoreClient(stack.url);
  await store.identify();

  const id = await store.createProject(`proj-${tag}`);
  const headers = await store.uiHeaders();

  await store.call("/api/workspaces/attach", { body: { access: "always", id, path: tide }, headers });
  await store.call("/api/workspaces/attach", { body: { access: "ask", id, path: old }, headers });
}, 180000);

afterAll(async () => {
  await stack?.stop();
  await chat?.close();
  await summary?.close();

  if (base) rmSync(base, { force: true, recursive: true });
});

describe.skipIf(!CAN_RUN)("a project with a start folder and two attached folders", () => {
  it("run_start lists every folder with where it came from and whether it asks; the always folder is read and written with no question", async () => {
    const ran = await ask("open", [read(join(tide, "NOTES.md")), { toolCalls: [{ arguments: { content: "from the model", path: join(tide, "made.txt") }, name: "write_file" }] }, { text: "done" }], ["--tools", "files-write", "--folder", harbor]);
    const list = isRecord(ran.events[0]?.folders) ? ran.events[0].folders.list : null;

    expect(ran.code).toBe(0);
    expect(list).toEqual(expect.arrayContaining([
      expect.objectContaining({ access: "open", path: harbor, source: "flag" }),
      expect.objectContaining({ access: "open", path: tide, source: "project" }),
      expect.objectContaining({ access: "ask", path: old, source: "project" }),
    ]));
    expect(ranAt(join(tide, "NOTES.md"))).toBe(true);
    expect(readFileSync(join(tide, "made.txt"), "utf8")).toBe("from the model");
    expect(events(ran, "approval_request")).toEqual([]);
  });

  it("the ask folder with nobody to ask: nothing reaches it, and the model is told there was nobody to ask", async () => {
    const ran = await ask("nobody", [read(join(old, "TODO.md")), { toolCalls: [{ arguments: { content: "x", path: join(old, "new.txt") }, name: "write_file" }] }, { text: "done" }], ["--tools", "files-write", "--folder", harbor]);
    const told = toolMessages(chat.chats[2]);

    expect(ran.code).toBe(0);
    expect(ranAt(old)).toBe(false);
    expect(existsSync(join(old, "new.txt"))).toBe(false);
    expect(told.at(-1)).toContain("nobody to ask");
    expect(told.at(-2)).toContain("nobody to ask");
  });

  it("the ask folder, asked over the approval channel: approved, it is read and written; the question is the folder one", async () => {
    const input = new PassThrough();

    input.write(`${JSON.stringify({ approval: 1, decision: "once" })}\n`);

    chat.script([read(join(old, "TODO.md")), { toolCalls: [{ arguments: { content: "yes", path: join(old, "approved.txt") }, name: "write_file" }] }, { text: "done" }]);

    const ran = await run(["ask", "--tools", "shell", "--folder", harborClone, "--shell-approval", "ask", "--approval-channel", "stdin-json", "--store", stack.url, "--model", chat.url, "--conv", `yes-${tag}`, "--question", "go", "--workspace", `proj-${tag}`], { cwd: base, home, stdin: input });

    input.end();
    expect(ran.code).toBe(0);
    expect(events(ran, "approval_request")).toHaveLength(1);
    expect(events(ran, "approval_request")[0]).toMatchObject({ folder: expect.stringContaining(old), kind: "folder", tool: "read_file" });
    expect(events(ran, "approval_answer").map((e) => e.decision)).toEqual(["once"]);
    expect(ranAt(join(old, "TODO.md"))).toBe(true);
    // asked once: the yes holds for the rest of the run
    expect(readFileSync(join(old, "approved.txt"), "utf8")).toBe("yes");
  });

  it("the ask folder, asked and refused: nothing ran at it, nothing was written, and the model is told the person did not allow it", async () => {
    const input = new PassThrough();

    input.write(`${JSON.stringify({ approval: 1, decision: "refuse" })}\n`);

    chat.script([read(join(old, "TODO.md")), { toolCalls: [{ arguments: { content: "no", path: join(old, "denied.txt") }, name: "write_file" }] }, { text: "done" }]);

    const ran = await run(["ask", "--tools", "shell", "--folder", harborClone, "--shell-approval", "ask", "--approval-channel", "stdin-json", "--store", stack.url, "--model", chat.url, "--conv", `no-${tag}`, "--question", "go", "--workspace", `proj-${tag}`], { cwd: base, home, stdin: input });

    input.end();
    expect(ran.code).toBe(0);
    // asked once: the no holds for the rest of the run, so the write was not asked about again
    expect(events(ran, "approval_answer").map((e) => e.decision)).toEqual(["refuse"]);
    expect(ranAt(old)).toBe(false);
    expect(existsSync(join(old, "denied.txt"))).toBe(false);
    expect(toolMessages(chat.chats[2]).slice(-2).every((m) => m.includes("the person did not allow"))).toBe(true);
  });
});
