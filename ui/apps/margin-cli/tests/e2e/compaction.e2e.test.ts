// Compaction beyond the plain case, on a throwaway store: in the middle of a run (a tool loop that fills the window), from the saved settings, and when the
// summary fails (the run goes on, and says so). The model and the summary writer are scripted.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isRecord, type JsonObject } from "../../src/json.js";
import { startStack, type Stack } from "../../src/stack.js";
import { StoreClient } from "../../src/store-client.js";
import { run, type Ran } from "../helpers/run.js";
import { startScriptedModel, type ScriptedModel, type Step } from "../helpers/scripted-model.js";

// a tool result of 20,000 characters is ceil(20000 / 3.5) = 5,715 tokens
const BIG = "word ".repeat(4000);

let chat: ScriptedModel;
let summary: ScriptedModel;
let stack: Stack;
let store: StoreClient;
let work: string;

const events = (ran: Ran, kind: string): JsonObject[] => ran.events.filter((e) => e.event === kind);
const roles = (body: JsonObject | undefined): string[] => (Array.isArray(body?.messages) ? body.messages.filter(isRecord).map((m) => String(m.role)) : []);

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-compaction-"));
  mkdirSync(join(work, "project"));
  chat = await startScriptedModel([], { toolAnswers: { read_file: BIG } });
  summary = await startScriptedModel();
  stack = await startStack({ modelUrl: chat.url, summaryUrl: summary.url });
  store = new StoreClient(stack.url);
}, 120000);

afterAll(async () => {
  await stack?.stop();
  await chat?.close();
  await summary?.close();
  rmSync(work, { force: true, recursive: true });
});

async function ask(conv: string, steps: Step[], extra: string[] = []): Promise<Ran> {
  chat.script(steps);

  return run(["ask", "--store", stack.url, "--model", chat.url, "--conv", conv, "--question", "read them all", "--folder", join(work, "project"), ...extra]);
}

describe("compaction in the middle of a run", () => {
  it("summarizes the older part of a run that has filled the window, in that request only (hand-worked: window 20,000, 70% is 14,000)", async () => {
    // Four model calls. After three reads the run holds 3 x 5,715 = 17,145 tokens of results plus the notes, past 14,000: before the fourth call the older steps
    // (the first two reads, 11,430 tokens) are replaced by their summary; the newest step is kept as it was (it alone is more than the 4,000 tokens kept as written).
    summary.script([{ text: "MIDRUN SUMMARY of the first two reads" }]);

    const call = (name: string) => ({ toolCalls: [{ arguments: { path: name }, name: "read_file" }] });
    const ran = await ask(`midrun-${Date.now()}`, [call("a.txt"), call("b.txt"), call("c.txt"), { text: "all read" }], ["--window", "20000"]);
    const midrun = events(ran, "compaction");

    expect(ran.code).toBe(0);
    expect(midrun).toHaveLength(1);
    expect(midrun[0]).toMatchObject({ kind: "midrun", threshold: 0.7, window: 20000 });
    expect(Number(midrun[0]?.tokensBefore)).toBeGreaterThan(14000);
    expect(Number(midrun[0]?.tokensAfter)).toBeLessThan(Number(midrun[0]?.tokensBefore));
    expect(summary.chats).toHaveLength(1);

    // the fourth request: the notes, the summary in place of the older steps, then the newest step as it was
    expect(roles(chat.chats[3])).toEqual(["system", "user", "assistant", "tool"]);
    expect(JSON.stringify(chat.chats[3]?.messages)).toContain("MIDRUN SUMMARY of the first two reads");
    expect(roles(chat.chats[2])).toEqual(["system", "user", "user", "assistant", "tool", "assistant", "tool"].slice(0, roles(chat.chats[2]).length));

    // nothing stored changed: the chat keeps all three results
    const conv = events(ran, "run_start")[0]?.flags;

    expect(isRecord(conv)).toBe(true);
    expect((await store.messagesOf([String(isRecord(conv) ? conv.conv : "")])).filter((m) => m.role === "tool")).toHaveLength(3);
  });

  it("a mid-run summary that fails is an event and a count, the run goes on with the messages as they were, and the exit says so", async () => {
    // the store asks again when the writer says nothing: every try is empty
    summary.script(Array.from({ length: 6 }, () => ({ text: "" })));

    const call = (name: string) => ({ toolCalls: [{ arguments: { path: name }, name: "read_file" }] });
    const ran = await ask(`midrun-fail-${Date.now()}`, [call("a.txt"), call("b.txt"), call("c.txt"), { text: "all read" }], ["--window", "20000"]);

    expect(events(ran, "compaction_failed")[0]).toMatchObject({ kind: "midrun" });
    expect(events(ran, "run_end")[0]).toMatchObject({ compactionFailed: 1, exit: "complete" });
    expect(ran.code).toBe(5);
    expect(roles(chat.chats[3])).toHaveLength(9); // nothing was replaced: the notes, the working-directory note, the question and three steps
  });

  it("is off when the saved settings switch automatic compaction off", async () => {
    const settings = join(work, "off.json");

    writeFileSync(settings, JSON.stringify({ compactionAuto: false }));
    summary.script([{ text: "never asked" }]);

    const call = (name: string) => ({ toolCalls: [{ arguments: { path: name }, name: "read_file" }] });
    const ran = await ask(`midrun-off-${Date.now()}`, [call("a.txt"), call("b.txt"), call("c.txt"), { text: "all read" }], ["--window", "20000", "--settings", settings]);

    expect(ran.code).toBe(0);
    expect(events(ran, "compaction")).toHaveLength(0);
    expect(summary.chats).toHaveLength(0);
  });
});

describe("the window", () => {
  it("is read from the model server's /props when --window is not given, and run_start says where it came from", async () => {
    const small = await startScriptedModel([{ text: "ok" }], { nCtx: 8192 });

    try {
      const ran = await run(["ask", "--store", stack.url, "--model", small.url, "--conv", `props-${Date.now()}`, "--question", "hi", "--folder", join(work, "project")]);

      expect(ran.events[0]?.window).toEqual({ source: "props", tokens: 8192 });
      expect(ran.code).toBe(0);
    } finally {
      await small.close();
    }
  });

  it("fails with a clear message when the model server cannot say and no flag is given", async () => {
    const silent = await startScriptedModel([], { nCtx: null });

    try {
      const ran = await run(["ask", "--store", stack.url, "--model", silent.url, "--conv", "x", "--question", "hi"]);

      expect(ran.code).toBe(1);
      expect(ran.stderr).toContain("could not read the model's window");
      expect(ran.stderr).toContain("--window N");
    } finally {
      await silent.close();
    }
  });
});

describe("a failed compaction", () => {
  it("in `ingest` is an event and a count, the replay goes on, and the exit is 5", async () => {
    const big = "word ".repeat(700);
    const file = join(work, "turns.jsonl");

    writeFileSync(file, Array.from({ length: 6 }, (_, i) => [JSON.stringify({ content: `Turn ${i}: ${big}`, role: "user" }), JSON.stringify({ content: `Answer ${i}: ${big}`, role: "assistant" })].join("\n")).join("\n"));
    summary.script([{ text: "" }, { text: "" }, { text: "" }, { text: "" }]);

    const ran = await run(["ingest", "--store", stack.url, "--conv", `fail-${Date.now()}`, "--file", file, "--window", "7000"]);

    expect(events(ran, "compaction_failed").length).toBeGreaterThan(0);
    expect(events(ran, "compaction_failed")[0]).toMatchObject({ kind: "auto" });
    expect(events(ran, "run_end")[0]).toMatchObject({ exit: "complete", turns: 6 });
    expect(Number(events(ran, "run_end")[0]?.compactionFailed)).toBeGreaterThan(0);
    expect(ran.code).toBe(5);
  });
});
