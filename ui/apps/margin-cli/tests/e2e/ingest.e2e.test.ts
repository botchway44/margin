// `ingest` end to end on a throwaway store: no chat model, compaction at the window and threshold given, the node and the episode in the store.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isRecord, type JsonObject } from "../../src/json.js";
import { startStack, type Stack } from "../../src/stack.js";
import { StoreClient } from "../../src/store-client.js";
import { run, type Ran } from "../helpers/run.js";
import { startScriptedModel, type ScriptedModel } from "../helpers/scripted-model.js";

let stack: Stack;
let chat: ScriptedModel;
let summary: ScriptedModel;
let store: StoreClient;
let work: string;

function write(name: string, lines: object[]): string {
  const path = join(work, name);

  writeFileSync(path, lines.map((l) => JSON.stringify(l)).join("\n"));

  return path;
}

const cli = (argv: string[]): Promise<Ran> => run(argv);
const event = (ran: Ran, kind: string): JsonObject[] => ran.events.filter((e) => e.event === kind);

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-ingest-"));
  chat = await startScriptedModel();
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

