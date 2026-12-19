// `--trace FILE`: every turn of the run, with the model's own reasoning, so how it thinks about a task can be read afterwards.
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createTrace } from "../../src/trace.js";

const call = (name: string, args: string) => ({ function: { arguments: args, name }, id: "c1", type: "function" as const });

describe("createTrace", () => {
  it("writes one JSON line per turn event, with the full reasoning, owner-only", () => {
    const file = join(mkdtempSync(join(tmpdir(), "trace-")), "run.jsonl");
    const trace = createTrace(file, () => 1000);

    trace.write({ turn: 1, type: "turn_start" });
    trace.write({
      content: "",
      final: false,
      reasoning: "I should read the brief first.",
      timings: { cache_n: 10, predicted_n: 40, predicted_ms: 800, prompt_n: 500, prompt_ms: 100 },
      toolCalls: [call("exec_shell_command", '{"command":"cat BRIEF.md"}')],
      type: "message",
    });
    trace.write({ result: { content: "x".repeat(5000), durationMs: 5, isError: false }, skipped: false, toolCall: call("exec_shell_command", "{}"), type: "tool_result" });
    trace.write({ reason: "complete", type: "done" });
    trace.close();

    const rows = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));

    expect(rows.map((r) => r.event)).toEqual(["turn_start", "message", "tool_result", "done"]);
    expect(rows[1]).toMatchObject({ content: "", final: false, reasoning: "I should read the brief first.", timings: { predicted_n: 40, prompt_n: 500 }, turn: 1 });
    expect(rows[1].toolCalls).toEqual([{ arguments: '{"command":"cat BRIEF.md"}', name: "exec_shell_command" }]);
    expect(rows[2].content.length).toBeLessThan(3000);
    expect(rows[2]).toMatchObject({ isError: false, name: "exec_shell_command", turn: 1 });
    expect(rows[3]).toMatchObject({ reason: "complete" });
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("does nothing when no file is given", () => {
    const trace = createTrace(undefined, () => 0);

    trace.write({ turn: 1, type: "turn_start" });
    trace.close();
  });
});

describe("createTrace records the model", () => {
  it("a message record carries the raw model string the server reported, or null before one", () => {
    const file = join(mkdtempSync(join(tmpdir(), "trace-")), "run.jsonl");
    const trace = createTrace(file, () => 1);
    const reply = { content: "a", final: false, type: "message" as const };

    trace.write({ turn: 1, type: "turn_start" });
    trace.write(reply);
    trace.write({ type: "model", model: "/m/x/Q4.gguf" });
    trace.write({ turn: 2, type: "turn_start" });
    trace.write(reply);
    trace.close();

    const rows = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));

    expect(rows[1].model).toBeNull();
    expect(rows[3]).toMatchObject({ event: "message", model: "/m/x/Q4.gguf" });
  });
});
