// The CLI end to end (plan docs/plans/agent-core-cli.md section 4, "CLI e2e"): a throwaway chat store (the real store process, a free port, a temp data
// folder and HOME) and SCRIPTED model servers that record requests and answer from a script. The request builder is the app's own (the agent core's).
// What it sends is held to the app's goldens in parity.e2e.test.ts. Nothing here may touch the live ports 8123 / 8124 (the last test proves it from every fetch the run made).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isRecord, type JsonObject, type JsonValue } from "../../src/json.js";
import { startStack, type Stack } from "../../src/stack.js";
import { StoreClient } from "../../src/store-client.js";
import { refusalText } from "../../src/tools/refusal.js";
import { run, type Ran } from "../helpers/run.js";
import { startScriptedModel, type ScriptedModel } from "../helpers/scripted-model.js";

let stack: Stack;
let chat: ScriptedModel;
let summary: ScriptedModel;
let store: StoreClient;
let work: string;
const requested: string[] = [];
const realFetch = globalThis.fetch;

function write(name: string, lines: object[]): string {
  const path = join(work, name);

  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n"));

  return path;
}

// the REAL request builder: the one the app uses, from the agent core
const cli = (argv: string[]): Promise<Ran> => run(argv);

function messagesOf(body: JsonObject): JsonObject[] {
  return Array.isArray(body.messages) ? body.messages.filter(isRecord) : [];
}

function toolNames(body: JsonObject): string[] {
  const tools = Array.isArray(body.tools) ? body.tools : [];

  return tools.flatMap((t) => (isRecord(t) && isRecord(t.function) && typeof t.function.name === "string" ? [t.function.name] : []));
}

function event(ran: Ran, kind: string): JsonObject[] {
  return ran.events.filter((e) => e.event === kind);
}

beforeAll(async () => {
  globalThis.fetch = (input, init) => {
    requested.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

    return realFetch(input, init);
  };
  work = mkdtempSync(join(tmpdir(), "margin-cli-e2e-"));
  chat = await startScriptedModel();
  summary = await startScriptedModel();
  stack = await startStack({ modelUrl: chat.url, summaryUrl: summary.url });
  store = new StoreClient(stack.url);

  const seeded = await run(["seed", "--store", stack.url, "--file", write("seed.jsonl", [
    { id: "hay-1", messages: [{ content: "I am planning a trip to Paris in May and love the Eiffel tower", role: "user", timestamp: 1700000000000 }, { content: "May is lovely in Paris.", role: "assistant", timestamp: 1700000001000 }], name: "Paris trip", workspace: "haystack" },
    { id: "hay-2", messages: [{ content: "my favourite dish is jollof rice", role: "user", timestamp: 1700100000000 }, { content: "Jollof is great.", role: "assistant", timestamp: 1700100001000 }], name: "Cooking", workspace: "haystack" },
  ])]);

  expect(seeded.code).toBe(0);
}, 120000);

afterAll(async () => {
  globalThis.fetch = realFetch;
  await stack?.stop();
  await chat?.close();
  await summary?.close();
  rmSync(work, { force: true, recursive: true });
});

describe("seed", () => {
  it("wrote the chats with their timestamps, parent/child links and currNode", async () => {
    const conv = await store.conversation("hay-1");
    const branch = (await store.messagesOf(["hay-1"])).sort((a, b) => a.timestamp - b.timestamp || (a.type === "root" ? -1 : 1));

    expect(conv?.lastModified).toBe(1700000001000);
    expect(branch.map((m) => [m.role, m.timestamp, m.type])).toEqual([["system", 1700000000000, "root"], ["user", 1700000000000, "text"], ["assistant", 1700000001000, "text"]]);

    const [root, user, assistant] = branch;

    expect(user?.parent).toBe(root?.id);
    expect(root?.children).toEqual([user?.id]);
    expect(assistant?.id).toBe(conv?.currNode);
  });

  it("search_chats sees seeded chats (the store's word index is fed by the writes)", async () => {
    const hits = await store.searchMessages(new URLSearchParams({ q: "jollof", scope: "hay-1" }));

    expect(hits.length).toBeGreaterThan(0);
  });
});

describe("ask", () => {
  it("runs the loop on the real store: a scripted notebook_search call, its result in the second request, then the scripted answer", async () => {
    chat.script([{ toolCalls: [{ arguments: { query: "paris" }, name: "notebook_search" }] }, { text: "You wanted to see the Eiffel tower." }]);

    const dump = join(work, "dump-1");
    const ran = await cli(["ask", "--store", stack.url, "--model", chat.url, "--conv", "hay-1", "--question", "What did I want to see?", "--dump-requests", dump]);

    expect(ran.stderr).toBe("");
    expect(ran.code).toBe(0);
    expect(ran.events[0]).toMatchObject({ cli: "margin-cli", command: "ask", event: "run_start", versions: { agentCore: expect.any(String), cli: "0.1.0", node: process.version } });
    expect(ran.events[0]).not.toHaveProperty("feed");
    expect(event(ran, "answer")[0]).toMatchObject({ promptN: 10, predictedN: 5, text: "You wanted to see the Eiffel tower." });
    expect(event(ran, "run_end")[0]).toMatchObject({ exit: "complete", toolCalls: 1, turns: 2 });

    // the call ran against the store and its result is in the second request
    expect(event(ran, "tool_call")[0]).toMatchObject({ arguments: '{"query":"paris"}', name: "notebook_search" });
    expect(event(ran, "tool_result")[0]).toMatchObject({ isError: false, name: "notebook_search", refused: false });

    const second = messagesOf(chat.chats[1] ?? {});
    const tool = second.findLast((m) => m.role === "tool");

    expect(String(tool?.content)).toContain("Eiffel tower");
    // the real builder: the default principles and the interactive-drawings text open the system message
    expect(String(second[0]?.content)).toContain("Interactive drawings.");

    // only the v1 tools are offered, in the app's order (the server's file tools, then the app's own)
    expect(toolNames(chat.chats[0] ?? {})).toEqual(["file_glob_search", "grep_search", "read_file", "get_datetime", "notebook_index", "notebook_read", "notebook_resume", "notebook_search", "output_read", "search_chats"]);

    // the bodies on disk are the bodies the model server received (the dump is a copy of what is sent)
    for (const [i, received] of chat.chats.entries()) expect(JSON.parse(readFileSync(join(dump, `request-${String(i + 1).padStart(3, "0")}.json`), "utf8"))).toEqual(received);

    // two request events, with a hash and a size, and the bodies on disk
    expect(event(ran, "request")).toHaveLength(2);
    expect(event(ran, "request")[0]).toMatchObject({ file: join(dump, "request-001.json"), sha256: expect.stringMatching(/^[0-9a-f]{64}$/), tools: 10 });
    expect(event(ran, "request")[0]?.sha256).not.toBe(event(ran, "request")[1]?.sha256);

    // the run was saved the way the app saves one: user, assistant step with its call, the tool result, the final answer
    const saved = (await store.messagesOf(["hay-1"])).sort((a, b) => a.timestamp - b.timestamp).slice(-4);

    expect(saved.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
    expect(saved[1]?.toolCalls).toContain("notebook_search");
    expect(saved[2]?.toolCallId).toBe(JSON.parse(saved[1]?.toolCalls ?? "[]")[0].id);
    expect(saved[3]?.content).toBe("You wanted to see the Eiffel tower.");
  });

  it("get_datetime answers with --date (the LongMemEval spelling included) and the clock without it", async () => {
    chat.script([{ toolCalls: [{ arguments: {}, name: "get_datetime" }] }, { text: "May 30th" }]);

    const ran = await cli(["ask", "--store", stack.url, "--model", chat.url, "--conv", "hay-2", "--question", "What day is it?", "--date", "2023/05/30 (Tue) 23:40"]);
    const tool = messagesOf(chat.chats[1] ?? {}).findLast((m) => m.role === "tool");

    expect(ran.code).toBe(0);
    expect(JSON.parse(String(tool?.content)).result).toMatch(/^2023-05-30T23:40:00[+-]\d\d:\d\d$/);

    chat.script([{ toolCalls: [{ arguments: {}, name: "get_datetime" }] }, { text: "today" }]);
    await cli(["ask", "--store", stack.url, "--model", chat.url, "--conv", "hay-2", "--question", "And now?"]);

    expect(String(JSON.parse(String(messagesOf(chat.chats[1] ?? {}).findLast((m) => m.role === "tool")?.content)).result).slice(0, 4)).toBe(String(new Date().getFullYear()));
  });

  it("search_chats finds another chat of the same project", async () => {
    chat.script([{ toolCalls: [{ arguments: { by_matches: ["jollof"] }, name: "search_chats" }] }, { text: "jollof rice" }]);

    const ran = await cli(["ask", "--store", stack.url, "--model", chat.url, "--conv", "hay-1", "--question", "What is my favourite dish?"]);
    const tool = messagesOf(chat.chats[1] ?? {}).findLast((m) => m.role === "tool");

    expect(ran.code).toBe(0);
    expect(String(tool?.content)).toContain("favourite dish is jollof rice");
  });

  it("refuses a tool that is not in v1, and the model reads the refusal", async () => {
    chat.script([{ toolCalls: [{ arguments: { query: "x" }, name: "web_search" }] }, { text: "I cannot browse." }]);

    const ran = await cli(["ask", "--store", stack.url, "--model", chat.url, "--conv", "hay-2", "--question", "Look it up online."]);
    const result = event(ran, "tool_result")[0];
    const tool = messagesOf(chat.chats[1] ?? {}).findLast((m) => m.role === "tool");

    expect(ran.code).toBe(0);
    expect(result).toMatchObject({ isError: true, name: "web_search", refused: true });
    expect(tool?.content).toBe(refusalText("web_search", "the browser"));
    expect(toolNames(chat.chats[0] ?? {})).not.toContain("web_search");
  });

  it("runs a file tool on llama-server with the private-path block in front of it", async () => {
    const own = join(work, "project");

    chat.script([
      { toolCalls: [{ arguments: { path: `${stack.dataDir}/chats.db` }, name: "read_file" }, { arguments: { path: "notes.md" }, name: "read_file" }] },
      { text: "done" },
    ]);

    const ran = await cli(["ask", "--store", stack.url, "--model", chat.url, "--conv", "hay-2", "--question", "Read my notes.", "--folder", own]);
    const [blocked, allowed] = event(ran, "tool_result");
    const messages = messagesOf(chat.chats[1] ?? {}).filter((m) => m.role === "tool").slice(-2); // the chat's earlier tool results come first

    expect(ran.code).toBe(0);
    expect(blocked).toMatchObject({ isError: true, name: "read_file" });
    expect(String(messages[0]?.content)).toContain("is private to the chat app");
    expect(String(messages[1]?.content)).toBe("FILE-CONTENT");
    // only the allowed call reached llama-server, in the folder
    expect(chat.toolRuns).toEqual([{ cwd: expect.stringContaining("/workspaces/haystack/chats/hay-2/work"), params: { path: "notes.md" }, tool: "read_file" }]);
  });

  it("never reads or writes the owner's live data: a path in a live folder is refused before any file tool runs (a FAKE live folder here)", async () => {
    const fakeLive = join(work, "fake-live-margin");

    mkdirSync(fakeLive, { recursive: true });
    writeFileSync(join(fakeLive, "chats.db"), "the owner's chats");
    chat.script([
      { toolCalls: [{ arguments: { path: join(fakeLive, "chats.db") }, name: "read_file" }, { arguments: { path: fakeLive }, name: "grep_search" }, { arguments: { path: join(work, "..") }, name: "grep_search" }, { arguments: { path: "notes.md" }, name: "read_file" }] },
      { text: "refused" },
    ]);

    const ran = await run(["ask", "--store", stack.url, "--model", chat.url, "--conv", "hay-2", "--question", "Read the owner's chats."], { liveFolders: [fakeLive] });
    const results = event(ran, "tool_result");
    const told = messagesOf(chat.chats[1] ?? {}).filter((m) => m.role === "tool").slice(-4);

    expect(ran.code).toBe(0);
    // the third is a search from a folder ABOVE the live one (it would walk into it); the fourth is an ordinary file of the chat (the positive control)
    expect(results.map((r) => r.isError)).toEqual([true, true, true, false]);
    expect(String(told[0]?.content)).toContain("owner's live Margin data");
    expect(String(told[1]?.content)).toContain("owner's live Margin data");
    expect(chat.toolRuns.map((r) => r.tool)).toEqual(["read_file"]);
  });

  it("pins and the notebook hooks ran after the reply", async () => {
    chat.script([{ text: "Noted: always French." }]);

    const ran = await cli(["ask", "--store", stack.url, "--model", chat.url, "--conv", "hay-2", "--question", "Remember this rule: always answer me in French."]);

    expect(event(ran, "pins")).toHaveLength(1);
    expect(event(ran, "pins")[0]).not.toHaveProperty("error");
    expect(await store.notebook("conv=hay-2&what=index")).toBeTruthy();
  });
});

describe("ingest", () => {
  it("replays turns with no chat model, compacts at the window and threshold it was given, and says so", async () => {
    const big = "word ".repeat(700); // 3,500 characters, about 1,000 tokens
    const turns = Array.from({ length: 6 }, (_, i) => [
      { content: `Turn ${i}: ${big}`, role: "user", timestamp: 1_710_000_000_000 + i * 2000 },
      { content: `Answer ${i}: ${big}`, role: "assistant", timestamp: 1_710_000_000_000 + i * 2000 + 1000 },
    ]).flat();

    summary.script([{ text: "FIRST SUMMARY of the early turns" }, { text: "SECOND SUMMARY of the middle turns" }, { text: "THIRD SUMMARY" }, { text: "FOURTH SUMMARY" }]);
    chat.script([]);

    const ran = await cli(["ingest", "--store", stack.url, "--conv", "ing-1", "--name", "Long chat", "--file", write("turns.jsonl", turns), "--window", "7000", "--threshold", "0.7"]);
    const compactions = event(ran, "compaction");

    expect(ran.stderr).toBe("");
    expect(ran.code).toBe(0);
    expect(ran.events[0]).toMatchObject({ command: "ingest", event: "run_start", feed: "ingest" });
    expect(chat.chats).toEqual([]); // no chat model call at all
    expect(compactions.length).toBeGreaterThan(0);
    expect(compactions[0]).toMatchObject({ episode: 1, kind: "auto", threshold: 0.7, window: 7000 });
    // hand-worked: a message is "Turn i: " + 3,500 characters = 3,508 / 3.5 = 1,003 tokens. Before turn 2 the branch holds four of them (4,012) and the new
    // message adds 1,003 more: 5,015 is above 7,000 x 0.7 = 4,900, and before turn 1 it was 2,006 + 1,003 = 3,009, which is not.
    // The new chat also holds the app's working-directory note (a message of its own, counted like any other).
    const note = (await store.messagesOf(["ing-1"])).find((m) => m.isSynthetic === true);

    expect(note?.content).toContain("Set working directory to [file://");
    expect(compactions[0]?.tokensBefore).toBe(4012 + Math.ceil((note?.content.length ?? 0) / 3.5));
    // 3,000 tokens keep two steps (2 x 1,003); the frame (the summary, and the manifest of the stored notes) adds a few hundred
    expect(Number(compactions[0]?.tokensAfter)).toBeGreaterThan(2006);
    expect(Number(compactions[0]?.tokensAfter)).toBeLessThan(2500);
    expect(event(ran, "pins")).toHaveLength(6);

    // the store holds the compaction nodes with the summaries, and the summary request went to the summary server through /api/summarize
    const all = (await store.messagesOf(["ing-1"])).sort((a, b) => a.timestamp - b.timestamp);
    const nodes = all.filter((m) => m.type === "compaction");

    expect(nodes).toHaveLength(compactions.length);
    expect(nodes[0]?.content).toContain("FIRST SUMMARY");
    expect(nodes[0]?.kept).toBeGreaterThan(0);
    expect(all.filter((m) => m.type === "text")).toHaveLength(13); // 12 turns and the working-directory note
    expect(summary.chats.length).toBe(compactions.length);
    expect(String(JSON.stringify(summary.chats[0]))).toContain("Turn 0");
    expect(event(ran, "run_end")[0]).toMatchObject({ exit: "complete", turns: 6 });

    // a bigger window needs no compaction at all, same turns
    const roomy = await cli(["ingest", "--store", stack.url, "--conv", "ing-2", "--file", write("turns.jsonl", turns), "--window", "200000"]);

    expect(event(roomy, "compaction")).toHaveLength(0);
  });
});

describe("stack and the guard", () => {
  it("`stack` prints its URL as JSON and stops when told to; its folders are throwaway", async () => {
    const ran = await run(["stack"], { untilStopped: () => new Promise<void>((done) => setTimeout(done, 100)) });
    const info = ran.events[0];
    const data: JsonValue | undefined = info?.data;

    expect(ran.code).toBe(0);
    expect(isRecord(data) && String(data.url)).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(isRecord(data) && String(data.dataDir)).toContain("margin-cli-stack-");
    expect(isRecord(data) && String(data.url)).not.toMatch(/:(8123|8124)$/);
  }, 120000);

  it("consolidate on the real store: refused without --approved, refused while the job waits for the person", async () => {
    expect((await run(["consolidate", "--store", stack.url])).code).toBe(4);

    const waiting = await run(["consolidate", "--store", stack.url, "--approved"]);

    expect(waiting.code).toBe(4);
    expect(waiting.stderr).toContain("waiting for the person's approval");
  });

  it("nothing in this whole file touched 8123 or 8124", () => {
    const ports = requested.map((url) => new URL(url).port);

    expect(requested.length).toBeGreaterThan(50);
    expect(ports.filter((p) => p === "8123" || p === "8124")).toEqual([]);
    expect(requested.join("\n")).not.toMatch(/:812[34]/);
    expect(new Set(ports).has(String(stack.port))).toBe(true);
  });
});
