// C-475: every assistant message records which model wrote it: the last path segment as `model` and the raw string the server reported as `modelPath`.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runAsk, type AskDeps } from "../../src/ask.js";
import { collector } from "../../src/events.js";
import { isRecord, type JsonObject } from "../../src/json.js";
import { StoreClient } from "../../src/store-client.js";
import { askStore, type AskStore } from "../helpers/ask-store.js";
import { builderDouble } from "../helpers/builder-double.js";
import { type Step, startScriptedModel, type ScriptedModel } from "../helpers/scripted-model.js";

let work: string;
let model: ScriptedModel;
let current: AskStore | undefined;

const PATH_A = "/models/org/alpha/Alpha-Q4_K_M.gguf";
const PATH_B = "/models/org/beta/Beta-Q8_0.gguf";
const definition = (name: string): JsonObject => ({ function: { description: name, name, parameters: { properties: {}, type: "object" } }, type: "function" });

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "margin-cli-record-model-"));
  model = await startScriptedModel([], { definitions: ["read_file", "grep_search", "file_glob_search"].map(definition) });
});

afterAll(async () => {
  await model.close();
  rmSync(work, { force: true, recursive: true });
});

afterEach(async () => {
  await current?.store.close();
  current = undefined;
});

async function ask(steps: Step[]): Promise<JsonObject[]> {
  current = await askStore(join(work, "chat"));
  model.script(steps);

  const deps: AskDeps = {
    builder: builderDouble(), clock: () => new Date(0), compaction: null, conversationId: "c1", folder: { cwd: work, flag: null, noCwd: true }, home: null, live: [], maxTurns: 6, modelUrl: model.url,
    question: "q", runStart: { cli: "margin-cli", command: "ask", event: "run_start", flags: {}, notCovered: [], versions: { agentCore: "x", cli: "x", node: "x" } }, settings: {}, sink: collector(),
    store: new StoreClient(current.store.url), toolOptions: { searchChats: false, shell: false, write: false }, window: { source: "flag", tokens: 8000 },
  };

  await runAsk(deps);

  const puts = current.store.seen.filter((s) => s.method === "POST" && /^\/api\/messages\/(add|put)$/.test(s.path));

  // a message row is inserted with add (its parent gets the child by patch): the last write of each id is the row as stored
  const byId = new Map<unknown, JsonObject>();

  for (const doc of puts.flatMap((s) => (isRecord(s.body) && Array.isArray(s.body.docs) ? s.body.docs.filter(isRecord) : []))) byId.set(doc.id, doc);

  return [...byId.values()].filter((d) => d.role === "assistant");
}

describe("the model is recorded per assistant message", () => {
  it("a reply gets the short name and the exact path", async () => {
    const rows = await ask([{ model: PATH_A, text: "hi" }]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ model: "Alpha-Q4_K_M.gguf", modelPath: PATH_A });
  });

  it("two turns with different models give two different rows", async () => {
    const rows = await ask([{ model: PATH_A, toolCalls: [{ arguments: { path: "x" }, name: "read_file" }] }, { model: PATH_B, text: "done" }]);

    expect(rows.map((r) => r.modelPath)).toEqual([PATH_A, PATH_B]);
    expect(rows.map((r) => r.model)).toEqual(["Alpha-Q4_K_M.gguf", "Beta-Q8_0.gguf"]);
  });

  it("a reply whose server named no model has neither field", async () => {
    const rows = await ask([{ model: null, text: "hi" }]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("model");
    expect(rows[0]).not.toHaveProperty("modelPath");
  });
});
