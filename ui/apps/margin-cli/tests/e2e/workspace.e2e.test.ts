// `--workspace NAME` on `ask` and `ingest` (slice S5): a NEW chat made by these commands lands in the project NAME, with its work folder and the
// working-directory note exactly as a new chat has today. The same name is the same project across calls (a feed is many calls). A chat made with no flag is unchanged.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asString, isRecord, type JsonObject } from "../../src/json.js";
import { startStack, type Stack } from "../../src/stack.js";
import { StoreClient } from "../../src/store-client.js";
import { run, type Ran } from "../helpers/run.js";
import { startScriptedModel, type ScriptedModel } from "../helpers/scripted-model.js";

let stack: Stack;
let chat: ScriptedModel;
let store: StoreClient;
let work: string;

const ask = (conv: string, extra: string[]): Promise<Ran> => run(["ask", "--store", stack.url, "--model", chat.url, "--conv", conv, "--question", "hello there", "--window", "32768", "--no-cwd", ...extra]);

async function projectOf(conv: string): Promise<JsonObject | null> {
  const body = await store.call(`/api/workspaces/of?conv=${conv}`);
  const project = isRecord(body) ? body.project : null;

  return isRecord(project) ? project : null;
}

async function projectsNamed(name: string): Promise<JsonObject[]> {
  const body = await store.call("/api/workspaces");
  const listed = isRecord(body) && Array.isArray(body.workspaces) ? body.workspaces.filter(isRecord) : [];

  return listed.filter((row) => row.name === name);
}

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-ws-"));
  chat = await startScriptedModel();
  stack = await startStack({ modelUrl: chat.url });
  store = new StoreClient(stack.url);
  await store.identify();
}, 120000);

afterAll(async () => {
  await stack?.stop();
  await chat?.close();
  rmSync(work, { force: true, recursive: true });
});

describe("--workspace", () => {
  it("ask puts a new chat in the project, with its work folder and the working-directory note, and the same name is the same project", async () => {
    chat.script([{ text: "hi" }, { text: "hi again" }]);

    const first = await ask("ws-a", ["--workspace", "question-7"]);
    const second = await ask("ws-b", ["--workspace", "question-7"]);

    expect([first.code, second.code]).toEqual([0, 0]);
    expect(first.stderr).toBe("");
    expect(first.events[0]).toMatchObject({ command: "ask", event: "run_start", flags: { workspace: "question-7" } });

    const project = await projectOf("ws-a");

    expect(project).toMatchObject({ name: "question-7" });
    expect(asString((await projectOf("ws-b"))?.id)).toBe(asString(project?.id));
    expect(await projectsNamed("question-7")).toHaveLength(1);

    const [row] = await store.getRows("conversations", ["ws-a"]);
    const note = (await store.messagesOf(["ws-a"])).find((m) => m.isSynthetic === true);

    expect(asString(row?.workspaceId)).toBeTruthy();
    expect(note?.content).toContain("Set working directory to [file://");

    // the work folder is made inside the project, and the note names it
    const folder = await store.chatFolder("ws-a");

    expect(folder).toMatch(/\/workspaces\/question-7\/chats\/ws-a\/work$/);
    expect(note?.content).toContain(folder);
  }, 120000);

  it("search_chats of a chat in the project finds the project's other chats (that is what the project is for)", async () => {
    expect((await store.workspaceChats("ws-a", true)).map((c) => c.id).sort()).toEqual(["ws-a", "ws-b"]);
  });

  it("ingest puts a new chat in the project too", async () => {
    const file = join(work, "turns.jsonl");

    writeFileSync(file, [{ content: "I like tea", role: "user", timestamp: 1_710_000_000_000 }, { content: "Tea is nice.", role: "assistant", timestamp: 1_710_000_001_000 }].map((l) => JSON.stringify(l)).join("\n"));

    const ran = await run(["ingest", "--store", stack.url, "--conv", "ws-i", "--file", file, "--window", "32768", "--workspace", "question-7"]);

    expect(ran.code).toBe(0);
    expect(ran.events[0]).toMatchObject({ command: "ingest", flags: { workspace: "question-7" } });
    expect(asString((await projectOf("ws-i"))?.id)).toBe(asString((await projectOf("ws-a"))?.id));
    expect((await store.messagesOf(["ws-i"])).find((m) => m.isSynthetic === true)?.content).toContain("Set working directory to [file://");
  }, 120000);

  it("a chat made with no flag is in no project, as before, and an existing chat stays where it is", async () => {
    chat.script([{ text: "plain" }, { text: "again" }]);

    expect((await ask("ws-none", [])).code).toBe(0);
    expect(await projectOf("ws-none")).toBeNull();
    expect((await ask("ws-a", ["--workspace", "somewhere-else"])).code).toBe(0);
    expect((await projectOf("ws-a"))?.name).toBe("question-7");
    expect(await projectsNamed("somewhere-else")).toHaveLength(0); // only a NEW chat is placed: no project is made for a chat that exists
  }, 120000);
});
