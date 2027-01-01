// C-508: the repeat guard ends a run, as the app does (stores/agentic: loopStopped). The tools report the third block in a row through onLoopStop;
// a call whose result changes, or a call with other arguments, is never a loop.
import { buildGetDatetimeToolDefinition, BuiltInTool, LoopGuard, MemoryBudget } from "@margin/agent-core";
import { describe, expect, it } from "vitest";
import { StoreClient } from "../../src/store-client.js";
import { createRunTools } from "../../src/tools/index.js";
import { createShellRunner, SHELL_TOOL, type ShellEnv } from "../../src/tools/shell.js";
import type { ToolEnv } from "../../src/tools/index.js";

function setup(clock: () => Date) {
  const stops: number[] = [];
  const env: ToolEnv = { clock, conversationId: "c", extraRoots: [], folder: null, home: null, live: [], modelUrl: "http://127.0.0.1:1", notes: { allowed: [], aliases: [], dataDir: null, episodesDir: null, folderList: [], folderText: "", project: false, text: "" }, onLoopStop: () => stops.push(1), store: new StoreClient("http://127.0.0.1:1"), write: false };
  const tool = createRunTools([buildGetDatetimeToolDefinition()], env).find((t) => t.definition.function.name === BuiltInTool.BROWSER_GET_DATETIME);

  expect(tool).toBeDefined();

  const call = async (args: string) => (await tool?.execute({ function: { arguments: args, name: BuiltInTool.BROWSER_GET_DATETIME }, id: "1", type: "function" }, { pauseTimeout: () => () => undefined, signal: new AbortController().signal, update: () => undefined }))?.content ?? "";

  return { call, stops };
}

describe("loop stop in margin-cli tools", () => {
  it("the same call with the same result: runs twice, is blocked twice, and the fifth asks to stop the run", async () => {
    const { call, stops } = setup(() => new Date(0));
    const texts = [await call("{}"), await call("{}"), await call("{}"), await call("{}")];

    expect(texts[2]).toContain("Blocked: you already called");
    expect(texts[3]).toContain("Blocked: you already called");
    expect(stops).toHaveLength(0);

    await call("{}");

    expect(stops).toHaveLength(1);
  });

  it("the same call whose result changes every time is not a loop", async () => {
    let t = 0;
    const { call, stops } = setup(() => new Date((t += 60_000)));

    for (let i = 0; i < 12; i++) expect(await call("{}")).not.toContain("Blocked");

    expect(stops).toHaveLength(0);
  });

  it("calls with different arguments are not a loop", async () => {
    const { call, stops } = setup(() => new Date(0));

    for (let i = 0; i < 12; i++) expect(await call(JSON.stringify({ n: i }))).not.toContain("Blocked");

    expect(stops).toHaveLength(0);
  });
});

describe("loop stop through exec_shell_command", () => {
  it("a command repeated with the same output is blocked twice and the next one asks to stop the run (the guard answers before the store is asked)", async () => {
    const stops: number[] = [];
    const events: string[] = [];
    const guard = new LoopGuard();
    const args = JSON.stringify({ command: "echo hi" });
    const env: ShellEnv = { conversationId: "c", emit: (event) => events.push(JSON.stringify(event)), home: null, live: [], onLoopStop: () => stops.push(1), onUnsafe: () => undefined, recheckMode: async () => true, startFolder: "/work", store: new StoreClient("http://127.0.0.1:1"), unsafe: () => null };
    const run = createShellRunner(env, guard, new MemoryBudget());
    const call = { function: { arguments: args, name: SHELL_TOOL }, id: "1", type: "function" as const };

    // two earlier runs of the command that gave the same output
    guard.record(SHELL_TOOL, args, "hi\n");
    guard.record(SHELL_TOOL, args, "hi\n");

    expect((await run(call)).content).toContain("Blocked: you already called");
    expect((await run(call)).content).toContain("Blocked: you already called");
    expect(stops).toHaveLength(0);

    await run(call);

    expect(stops).toHaveLength(1);
  });
});
