// `--trace FILE`: every turn of the run, with the model's own reasoning, so how it thinks about a task can be read afterwards.
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { blockedLivePaths } from "@margin/agent-core";
import { fsPaths, LiveRefusal, refuseTracePath } from "../../src/guard.js";
import { createTrace, defaultTraceFile, prepareDefaultTrace, tracesFolder } from "../../src/trace.js";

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

describe("the default trace file", () => {
  it("is named by day, conversation and time, with a safe name of limited length", () => {
    const at = new Date(2026, 11, 19, 9, 5, 7);

    expect(defaultTraceFile("/t", "my chat/../x", at)).toBe("/t/margin-cli/2026-12-19-my-chat-..-x-090507.jsonl".replace("..-x", "---x"));
    expect(defaultTraceFile("/t", "a".repeat(200), at)).toBe(`/t/margin-cli/2026-12-19-${"a".repeat(60)}-090507.jsonl`);
    expect(defaultTraceFile("/t", "", at)).toBe("/t/margin-cli/2026-12-19-chat-090507.jsonl");
  });

  it("makes the folders owner-only and the file 0600", () => {
    const data = mkdtempSync(join(tmpdir(), "trace-data-"));
    const traces = tracesFolder(data);
    const file = defaultTraceFile(traces, "c1", new Date(0));
    const made = prepareDefaultTrace(traces, file);

    expect(made).toEqual({ path: file });
    expect(statSync(join(traces, "margin-cli")).mode & 0o777).toBe(0o700);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("warns and gives no path when the folder cannot be made, instead of throwing", () => {
    const data = mkdtempSync(join(tmpdir(), "trace-data-"));

    writeFileSync(join(data, "traces"), "a file, not a folder");

    const made = prepareDefaultTrace(tracesFolder(data), join(data, "traces", "margin-cli", "x.jsonl"));

    expect(made.path).toBeNull();
    expect(made.warning).toMatch(/no trace written/);
  });
});

describe("the live-folder exception for the trace writer", () => {
  const home = mkdtempSync(join(tmpdir(), "trace-home-"));
  const live = [join(home, ".margin")];
  const traces = tracesFolder(live[0] ?? "");

  mkdirSync(traces, { recursive: true });

  it("lets the writer use the default folder, at any depth", () => {
    expect(() => refuseTracePath(join(traces, "margin-cli", "a.jsonl"), "--trace", live, traces)).not.toThrow();
    expect(() => refuseTracePath(join(traces, "x", "y", "a.jsonl"), "--trace", live, traces)).not.toThrow();
  });

  it("still refuses any other trace path in the live folder, and a look-alike folder", () => {
    expect(() => refuseTracePath(join(live[0] ?? "", "chats", "a.jsonl"), "--trace", live, traces)).toThrow(LiveRefusal);
    expect(() => refuseTracePath(join(live[0] ?? "", "traces-other", "a.jsonl"), "--trace", live, traces)).toThrow(LiveRefusal);
    expect(() => refuseTracePath(join(traces, "..", "a.jsonl"), "--trace", live, traces)).toThrow(LiveRefusal);
  });

  it("does not give the model's tools the exception: its paths into the folder are blocked", () => {
    const blocked = blockedLivePaths("read_file", { path: join(traces, "margin-cli", "a.jsonl") }, { folder: null, home, live }, fsPaths);

    expect(blocked.length).toBeGreaterThan(0);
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
