// THE PARITY TEST (plan docs/plans/agent-core-cli.md section 5, slice S5): margin-cli sends the model the same request as the app, for the same chat.
// The app's side is B1's goldens, recorded from the real app (desktop/test/golden/requests/*.json, desktop/test/request-golden.mjs). The CLI's side runs
// here: the same chats are written into a throwaway store with `margin-cli seed`, `margin-cli ask` runs against a scripted model server that records
// what it is sent, and both are normalised by the app's own normaliser (desktop/test/helpers/request-normalise.mjs) and compared byte for byte.
// The only differences allowed are the three transformations in tests/helpers/golden.ts (the tool subset, the connector notes, the work-folder note).
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isRecord, parseJson, type JsonObject, type JsonValue } from "../../src/json.js";
import { startStack, type Stack } from "../../src/stack.js";
import { StoreClient } from "../../src/store-client.js";
import { expectedBody, expectedSummary, kit, normalise, readGolden, v1Tools, V1_TOOLS, type Golden } from "../helpers/golden.js";
import { run } from "../helpers/run.js";
import { startScriptedModel, type ScriptedModel, type Step } from "../helpers/scripted-model.js";

const SUMMARY = "Summary of the earlier talk: the person asked about harbours, beekeeping, volcanoes and more; each was explained in careful detail.";
const WINDOW = "32768"; // the window the app's scripted stack reports (desktop/test/helpers/stack.mjs FAKE_CONTEXT)

let stack: Stack;
let chat: ScriptedModel;
let summary: ScriptedModel;
let store: StoreClient;
let work: string;
let searchChatsDefinition: JsonValue;
const summaryBodies: string[] = [];
const realFetch = globalThis.fetch;

function toolsOf(golden: Golden): JsonValue[] {
  const tools = golden.requests[0]?.body.tools;

  return Array.isArray(tools) ? tools : [];
}

function nameOf(tool: JsonValue): string {
  return isRecord(tool) && isRecord(tool.function) ? String(tool.function.name) : "";
}

async function seedChat(id: string, name: string, rows: [string, string][]): Promise<void> {
  const messages = rows.map(([role, content], i) => ({ content, role, timestamp: 1_760_000_060_000 + i * 60_000 }));
  const file = join(work, `seed-${id}.jsonl`);

  writeFileSync(file, `${JSON.stringify({ createdAt: 1_760_000_000_000, id, messages, name })}\n`);
  expect((await run(["seed", "--store", stack.url, "--file", file])).code).toBe(0);
}

interface Sent {
  bodies: JsonObject[];
  headers: JsonObject[];
}

/** One `margin-cli ask` against the scripted model: what the model was sent (bodies, the headers the CLI sets) and the run's answer. */
async function ask(conv: string, question: string, steps: Step[]): Promise<Sent> {
  const dump = join(work, `dump-${randomUUID()}`);

  mkdirSync(dump);
  chat.script(steps);

  const ran = await run(["ask", "--store", stack.url, "--model", chat.url, "--conv", conv, "--question", question, "--window", WINDOW, "--dump-requests", dump]);

  expect(ran.stderr).toBe("");
  expect(ran.code).toBe(0);

  const bodies = readdirSync(dump).sort().map((f) => parseJson(readFileSync(join(dump, f), "utf8"))).filter(isRecord);

  expect(bodies).toHaveLength(chat.chats.length);

  return { bodies, headers: chat.chatHeaders.map((h) => ({ "content-type": h["content-type"] ?? null, "x-conversation-id": h["x-conversation-id"] ?? null })) };
}

/** Normalises what the CLI sent like the golden was, and compares it with what the golden says the app sent for the same chat, byte for byte. */
async function expectParity(golden: Golden, sent: Sent, options: { workDirNote: boolean; duplicatedNotes?: boolean; summaries?: string[] }): Promise<void> {
  const { normaliser, leftovers } = await normalise;
  const { firstDifference } = await kit;
  const normaliserFor = normaliser({ data: stack.dataDir, stack: dirname(stack.dataDir), store: stack.url, tmp: [], ui: chat.url });
  const tools = v1Tools(toolsOf(golden), searchChatsDefinition);

  expect(tools.map(nameOf)).toEqual(V1_TOOLS);

  const expected = {
    preEncodes: [],
    requests: golden.requests.map((r) => ({ body: expectedBody(r.body, tools, options), headers: { "content-type": r.headers["content-type"] ?? null, "x-conversation-id": r.headers["x-conversation-id"] ?? null } })),
    summaries: golden.summaries.map(expectedSummary),
  };
  const actual = normaliserFor.value({
    preEncodes: [],
    requests: sent.bodies.map((body, i) => ({ body, headers: sent.headers[i] ?? {} })),
    summaries: (options.summaries ?? []).map((text) => parseJson(text)),
  });

  expect(leftovers(JSON.stringify(actual)), "nothing of this run is left in what the CLI sent").toEqual([]);
  expect(firstDifference(parseJson(JSON.stringify(expected)), actual)).toBeNull();
  expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
}

beforeAll(async () => {
  expect(process.env.TZ).toBe("UTC");
  globalThis.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

    if (url.endsWith("/api/summarize") && typeof init?.body === "string") summaryBodies.push(init.body);

    return realFetch(input, init);
  };
  work = mkdtempSync(join(tmpdir(), "margin-cli-parity-"));

  const toolRound = readGolden("tool-round");
  const appTools = toolsOf(toolRound);
  const serverTools = appTools.filter((t) => ["file_glob_search", "grep_search", "read_file"].includes(nameOf(t))).filter(isRecord);
  const found = appTools.find((t) => nameOf(t) === "search_chats");

  if (!found || serverTools.length !== 3) throw new Error("the tool-round golden does not hold the tools the parity test needs");

  searchChatsDefinition = found;

  // what llama-server's read_file said in the golden: the text of the third tool message of the second request
  const second = toolRound.requests[1]?.body.messages;
  const readText = Array.isArray(second) ? second.filter(isRecord).findLast((m) => m.role === "tool")?.content : undefined;

  chat = await startScriptedModel([], { definitions: serverTools, toolAnswers: { read_file: typeof readText === "string" ? readText : "" } });
  summary = await startScriptedModel();
  stack = await startStack({ modelUrl: chat.url, summaryUrl: summary.url });
  store = new StoreClient(stack.url);
}, 120000);

afterAll(async () => {
  globalThis.fetch = realFetch;
  await stack?.stop();
  await chat?.close();
  await summary?.close();
  rmSync(work, { force: true, recursive: true });
});

describe("margin-cli sends the model what the app sends", () => {
  it("new chat: the default principles, the notes, the classic body fields", async () => {
    const sent = await ask(randomUUID(), "Explain how a heat pump works.", [{ text: "A heat pump moves heat instead of making it." }]);

    await expectParity(readGolden("new-chat"), sent, { workDirNote: true });
  });

  it("tool round: notebook_search, search_chats and read_file in one model turn, then the second request with the three results", async () => {
    const conv = randomUUID();

    await seedChat(conv, "zz-golden-tool-round", [
      ["user", "Please note: the invoice total for the stationery order is 1,240 cedis."],
      ["assistant", "Noted: the invoice total for the stationery order is 1,240 cedis, paid on the 4th."],
    ]);

    const folder = await store.call("/api/chatfolder", { body: { convId: conv } });
    const path = isRecord(folder) ? String(folder.path) : "";

    writeFileSync(join(path, "notes.txt"), "1. paper\n2. ink\n3. stamps\n");

    const sent = await ask(conv, "What did we decide about the invoice, and what is in notes.txt?", [
      { toolCalls: [{ arguments: { query: "invoice" }, name: "notebook_search" }, { arguments: { by_matches: ["invoice total"], include_current: true }, name: "search_chats" }, { arguments: { path: join(path, "notes.txt") }, name: "read_file" }] },
      { text: "The invoice total was 1,240 cedis, and notes.txt lists paper, ink and stamps." },
    ]);

    await expectParity(readGolden("tool-round"), sent, { workDirNote: false });
  });

  it("pins: the held block in the system message, then a pin removed and one added, told on the next message", async () => {
    const conv = randomUUID();
    const pin = async (action: string, body: JsonObject) => store.call(`/api/pins/${action}`, { body, headers: await store.uiHeaders() });

    await seedChat(conv, "zz-golden-pins", [["user", "Plan the launch party."], ["assistant", "Sure: what is the budget?"]]);

    for (const text of ["the budget is 48,500 cedis", "the party is on Friday"]) await pin("add", { conv, pin: { from: "you", text } });

    const first = await ask(conv, "Remind me of the budget.", [{ text: "The budget is 48,500 cedis." }]);
    const view = await store.call(`/api/pins?conv=${conv}`);
    const friday = isRecord(view) && Array.isArray(view.pins) ? view.pins.filter(isRecord).find((p) => p.text === "the party is on Friday") : undefined;

    await pin("remove", { conv, id: String(friday?.id) });
    await pin("add", { conv, pin: { from: "you", text: "the venue is the rooftop" } });

    const second = await ask(conv, "And where is it?", [{ text: "The venue is the rooftop; the budget is unchanged." }]);

    await expectParity(readGolden("pins-chat"), { bodies: [...first.bodies, ...second.bodies], headers: [...first.headers, ...second.headers] }, { duplicatedNotes: true, workDirNote: false });
  });

  it("after a compaction: the real auto-compaction (scripted summary writer), then the request with the framed summary, its ledger and manifest", async () => {
    const { topics, longText } = await kit;
    const conv = randomUUID();

    await seedChat(conv, "zz-golden-auto-compaction", topics.map((t, i): [string, string] => [i % 2 === 0 ? "user" : "assistant", (i % 2 === 0 ? `Tell me about ${t}. ` : "") + longText(t)]));
    summary.script([{ text: SUMMARY }]);
    summaryBodies.length = 0;

    const sent = await ask(conv, "Reply with only the word pong.", [{ text: "pong" }]);

    expect(summary.chats).toHaveLength(1);
    expect(summaryBodies).toHaveLength(1);

    // the node holds the summary: the store saved it (and the episode) through the endpoints the app uses
    const nodes = (await store.messagesOf([conv])).filter((m) => m.type === "compaction");

    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.content).toBe(SUMMARY);

    await expectParity(readGolden("auto-compaction"), sent, { summaries: summaryBodies, workDirNote: false });
  });

  it("me/: what the store holds about the person goes into the system message where the app puts it (after the drawings text), and the setting that turns it off does", async () => {
    mkdirSync(join(stack.dataDir, "me"), { recursive: true });
    writeFileSync(join(stack.dataDir, "me", "notes.md"), "# What Margin knows about you\n- Your favourite dish is jollof rice.\n");

    const conv = randomUUID();

    // the chat exists first: the store words the notes with the chat's own folder, which depends on its workspace
    await seedChat(conv, "zz-me-notes", [["user", "hello"], ["assistant", "hi"]]);

    const { text } = await store.memory(conv, Number(WINDOW));
    const golden = readGolden("new-chat");
    const first = golden.requests[0]?.body.messages;
    const system = Array.isArray(first) && isRecord(first[0]) ? String(first[0].content) : "";
    const principles = system.slice(0, system.indexOf("\n\n"));
    const explain = system.slice(system.indexOf("\n\n") + 2, system.indexOf("\n\nConnectors a scheduled job may use"));
    const sent = await ask(conv, "What do you know about me?", [{ text: "jollof" }]);
    const content = (body: JsonObject): string => (Array.isArray(body.messages) && isRecord(body.messages[0]) ? String(body.messages[0].content) : "");

    expect(text).toContain("jollof rice");
    expect(content(sent.bodies[0] ?? {})).toBe(`${principles}\n\n${explain}\n\n${text}`);

    // the app leaves me/ out when "learning memory" is off
    const settings = join(work, "no-memory.json");
    const dump = join(work, "dump-no-memory");

    writeFileSync(settings, JSON.stringify({ learningMemory: false }));
    mkdirSync(dump);
    chat.script([{ text: "no idea" }]);
    expect((await run(["ask", "--store", stack.url, "--model", chat.url, "--conv", randomUUID(), "--question", "q", "--settings", settings, "--dump-requests", dump])).code).toBe(0);

    const off = parseJson(readFileSync(join(dump, "request-001.json"), "utf8"));

    expect(isRecord(off) && content(off)).toBe(`${principles}\n\n${explain}`);
  });
});
