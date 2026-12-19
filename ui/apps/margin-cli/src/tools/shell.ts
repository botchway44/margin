// exec_shell_command for a headless run: the store's fenced route, behind a gate that never asks. `--tools shell` is the person's standing approval for
// commands that stay in the working folder, and for nothing else: whatever the app would put an "outside the folder" card in front of is refused here.
// The gate, in the app's order (stores/agentic/index.svelte.ts executeTool): arguments, background, live-folder scan, loop guard, the store's folder guard,
// the memory budget, then the run. Nothing is run on silence: no verdict from the store, no run.
import { blockedLivePaths, BuiltInTool, runFencedShell, shellDeclinedText, shellPaths, unansweredReason, type LoopGuard, type MemoryBudget, REPEAT_BLOCKED_MESSAGE, type ShellRefusalKind } from "@margin/agent-core";
import type { ToolCall, ToolResult } from "@ggml-org/llama-harness";
import { SHELL_TIMEOUT_CAP, type ShellEvent, type ShellRefusal } from "../events.js";
import { fsPaths } from "../guard.js";
import { sha256 } from "../hash.js";
import { isRecord, tryParseJson, type JsonValue } from "../json.js";
import type { ApprovalGate } from "../approval.js";
import type { StoreClient } from "../store-client.js";
import { refusalText } from "./refusal.js";

/** What the store uses when a command names no timeout (the standard limits' default). */
const DEFAULT_TIMEOUT_SECONDS = 120;

export const SHELL_TOOL = BuiltInTool.SERVER_EXEC_SHELL_COMMAND;

export interface ShellEnv {
  store: StoreClient;
  conversationId: string;
  /** the folder commands start in: `--folder` (real path), or the chat's own work folder with --no-cwd */
  startFolder: string;
  home: string | null;
  /** the owner's live Margin folders */
  live: readonly string[];
  emit(event: ShellEvent): void;
  /** `--shell-approval ask|all`: the person's decision comes after the gate and before the run. Absent (`auto`): the gate alone decides. */
  approval?: ApprovalGate | null;
  now?: () => number;
}

function blocked(content: string): ToolResult {
  return { content, durationMs: 0, isError: true };
}

/** The timeout the store is sent: whole seconds, never more than the cap (a longer one would outlive Node's fetch). */
export function clampedTimeout(timeout: JsonValue | undefined): number | undefined {
  if (typeof timeout !== "number" || !Number.isFinite(timeout)) return undefined;

  const seconds = Math.round(timeout);

  return seconds >= 1 ? Math.min(seconds, SHELL_TIMEOUT_CAP) : undefined;
}

function storeRefusal(kind: ShellRefusalKind): ShellRefusal {
  return kind;
}

/** The shell's `execute`: one call through the gate. `loopGuard` and `budget` are the run's own, shared with the other tools. */
export function createShellRunner(env: ShellEnv, loopGuard: LoopGuard, budget: MemoryBudget): (call: ToolCall, signal?: AbortSignal, pauseTimeout?: () => () => void) => Promise<ToolResult> {
  const now = env.now ?? Date.now;

  return async (call, signal, pauseTimeout) => {
    const started = now();
    const done = (result: ToolResult, fields: Partial<ShellEvent> & { refusal: ShellRefusal | null }): ToolResult => {
      env.emit({ event: "shell", exitCode: null, fenceRefused: false, id: call.id, outputChars: result.content.length, outputSha256: sha256(result.content), ran: false, seconds: Math.round((now() - started) / 10) / 100, timedOut: false, ...fields });

      return result;
    };
    const refuse = (content: string, refusal: ShellRefusal): ToolResult => done(blocked(content), { refusal });
    const argsJson = call.function.arguments;
    const parsed = argsJson.trim() ? tryParseJson(argsJson) : {};
    const args = parsed !== null && isRecord(parsed) ? parsed : null;
    const command = args?.command;

    if (args === null || typeof command !== "string" || !command.trim()) return refuse(`Error: the arguments of ${SHELL_TOOL} are not a JSON object.`, "arguments");

    if (args.background === true) return refuse(refusalText(`${SHELL_TOOL} with background`, "approvals"), "background");

    // the courtesy scan: the paths the command names, each judged on where the disk leads it. The kernel fence is the wall; this says so before anything is sent
    const live = shellPaths(command).flatMap((path) => blockedLivePaths("read_file", { path }, { folder: env.startFolder, home: env.home, live: env.live }, fsPaths));

    if (live.length) return refuse(`Blocked: ${[...new Set(live)].join(", ")} is the owner's live Margin data, which margin-cli never reads or writes. Do not try another way around this.`, "live-path");

    const verdict = loopGuard.check(SHELL_TOOL, argsJson);

    if (verdict.action !== "run") return refuse(REPEAT_BLOCKED_MESSAGE(SHELL_TOOL, verdict.action === "block" ? verdict.times : 3), "repeat");

    const answer = await env.store.folderGuard(env.conversationId, SHELL_TOOL, { command }, env.startFolder, call.id);

    if (answer === null) return refuse(`Not run: ${unansweredReason(SHELL_TOOL)}`, "guard-unanswered");

    if (answer.verdict === "blocked") return refuse(answer.reason ? `Not run: ${answer.reason}` : `Blocked: ${answer.blocked.join(", ")} is private to the chat app (it holds other chats).`, "guard-blocked");

    // "ask": the app would put the outside-the-folder card in front of the person; there is nobody to ask, and the answer is no
    if (answer.verdict !== "allow") return refuse(refusalText(`${SHELL_TOOL} outside the working folder`, "approvals"), "guard-ask");

    // only a call the gate let through is ever put to the person; the wait is not part of the tool's time (the app's clock stops on a card too)
    if (env.approval) {
      const resume = pauseTimeout?.();

      try {
        if (!(await env.approval.review(command, env.startFolder, clampedTimeout(args.timeout) ?? DEFAULT_TIMEOUT_SECONDS, signal))) return refuse(shellDeclinedText(), "declined");
      } finally {
        resume?.();
      }
    }

    const overBudget = budget.charge(SHELL_TOOL, argsJson);

    if (overBudget) return refuse(overBudget, "budget");

    const run = await runFencedShell(env.store.storePorts(), { command, timeout: clampedTimeout(args.timeout) }, env.conversationId, signal);
    const result: ToolResult = { content: run.output.content, durationMs: now() - started, isError: run.output.isError };

    loopGuard.record(SHELL_TOOL, argsJson, run.output.content);

    if (run.output.isError) budget.refund(SHELL_TOOL, argsJson);

    const text = run.answer?.output ?? run.output.content;

    env.emit({
      event: "shell",
      exitCode: run.answer?.exit_code ?? null,
      fenceRefused: run.answer?.fence_refused === true,
      id: call.id,
      outputChars: text.length,
      outputSha256: sha256(text),
      ran: run.started,
      refusal: run.refusal === null ? null : storeRefusal(run.refusal),
      seconds: Math.round((now() - started) / 10) / 100,
      timedOut: run.answer?.timed_out === true,
    });

    return result;
  };
}
