// C-444: the headless run's file tools fail closed like the app's. A call the store gives no verdict on is refused (reads and searches too), with a folder or
// without one; a call with no folder is still judged by the store, and runs from the folder the store judged it from.
import type { ToolCall } from "@ggml-org/llama-harness";
import { afterEach, describe, expect, it } from "vitest";
import { createRunTools, type ToolEnv } from "../../src/tools/index.js";
import { StoreClient } from "../../src/store-client.js";
import { fakeStore, type FakeStore } from "../helpers/fake-store.js";

let store: FakeStore | undefined;

afterEach(async () => {
  await store?.close();
  store = undefined;
});

const ALLOW = { blocked: [], canRemember: false, folder: "/work", folderStatus: "ok", paths: [], reason: "", verdict: "allow" };

function callOf(name: string, args: object): ToolCall {
  return { function: { arguments: JSON.stringify(args), name }, id: "call_1", type: "function" };
}

async function run(guard: { status?: number; body: object }, folder: string | null, name = "read_file", args: object = { path: "a.txt" }) {
  store = await fakeStore({ "POST /api/folderguard/check": { body: JSON.parse(JSON.stringify(guard.body)), status: guard.status } });

  const toolCalls: { body: string; cwd: string | null }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    toolCalls.push({ body: String(init?.body ?? ""), cwd: new Headers(init?.headers).get("x-tool-cwd") });

    return new Response(JSON.stringify({ plain_text_response: "FILE-TEXT" }), { headers: { "content-type": "application/json" }, status: 200 });
  };
  const env: ToolEnv = {
    clock: () => new Date(0),
    conversationId: "c1",
    extraRoots: [],
    fetchImpl,
    folder,
    home: "/home/u",
    live: [],
    modelUrl: "http://127.0.0.1:1",
    notes: { aliases: [], allowed: [], dataDir: null, episodesDir: null, folderList: [], folderText: "", project: false, text: "" },
    store: new StoreClient(store.url),
    write: false,
  };
  const [tool] = createRunTools([{ function: { name, parameters: {} }, type: "function" }], env);
  const result = await tool.execute(callOf(name, args), { pauseTimeout: () => () => undefined, signal: new AbortController().signal, update: () => undefined });

  return { result, seen: store.seen.filter((s) => s.path === "/api/folderguard/check"), toolCalls };
}

describe("margin-cli file tools with no store verdict", () => {
  for (const [why, guard] of Object.entries({ "a 500": { body: { error: "x" }, status: 500 }, "a body that is no verdict": { body: { nope: 1 } }, "a 404": { body: { error: "x" }, status: 404 } })) {
    for (const folder of ["/proj", null]) {
      for (const tool of ["read_file", "grep_search", "file_glob_search"]) {
        it(`${tool} is refused: ${why}, ${folder ? "a folder" : "no folder"}`, async () => {
          const { result, toolCalls } = await run(guard, folder, tool, tool === "read_file" ? { path: "a.txt" } : { path: "/work/sub", pattern: "x", include: "*" });

          expect(result.isError).toBe(true);
          expect(String(result.content)).toMatch(/^Not run: .*could not be reached/);
          expect(toolCalls).toEqual([]); // llama-server was never asked
        });
      }
    }
  }
});

describe("margin-cli file tools with no folder", () => {
  it("still ask the store, with the folder left out, and run from the folder the store judged from", async () => {
    const { result, seen, toolCalls } = await run({ body: ALLOW }, null);

    expect(seen).toHaveLength(1);
    expect(seen[0].body).not.toHaveProperty("folder");
    expect(String(result.content)).toContain("FILE-TEXT");
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].cwd).toBe("/work");
  });

  it("with a folder, the folder is sent and used", async () => {
    const { seen, toolCalls } = await run({ body: { ...ALLOW, folder: "/proj" } }, "/proj");

    expect(seen[0].body).toMatchObject({ folder: "/proj" });
    expect(toolCalls[0].cwd).toBe("/proj");
  });

  it("an allow that names no folder to run from does not run", async () => {
    const { result, toolCalls } = await run({ body: { ...ALLOW, folder: "" } }, null);

    expect(result.isError).toBe(true);
    expect(toolCalls).toEqual([]);
  });
});
