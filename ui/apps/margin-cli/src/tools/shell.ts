// exec_shell_command for a headless run: the store's fenced route, behind a gate. With nobody present (`auto`) a command that stays in the working folder runs
// and whatever the app would put an "outside the folder" card in front of is refused here. With a person (`ask`, after the yes) or `all`, a flagged command
// is not refused: the person answers, and the store is sent `approved: true` for that one command (C-474). `approved` comes only from the approval gate.
// The gate, in the app's order (stores/agentic/index.svelte.ts executeTool): arguments, background, live-folder scan, loop guard, the store's folder guard,
// the memory budget, then the run. Nothing is run on silence: no verdict from the store, no run.
import { blockedLivePaths, BuiltInTool, runFencedShell, shellDeclinedText, shellPaths, unansweredReason, type LoopGuard, type MemoryBudget, REPEAT_BLOCKED_MESSAGE, type ShellRefusalKind } from "@margin/agent-core";
import type { ToolCall, ToolResult } from "@ggml-org/llama-harness";
import { SHELL_TIMEOUT_CAP, type ShellEvent, type ShellRefusal } from "../events.js";
import { fsPaths } from "../guard.js";
import { sha256 } from "../hash.js";
import { isRecord, tryParseJson, type JsonValue } from "../json.js";
import type { ApprovalGate } from "../approval.js";
import type { GuardVerdict, StoreClient } from "../store-client.js";
import { refusalText } from "./refusal.js";

/** What the store uses when a command names no timeout (the standard limits' default). */
const DEFAULT_TIMEOUT_SECONDS = 120;

export const SHELL_TOOL = BuiltInTool.SERVER_EXEC_SHELL_COMMAND;

export interface ShellEnv {
  /** the repeat guard said stop: the run ends after this step (set by createRunTools from ToolEnv.onLoopStop) */
  onLoopStop?: () => void;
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
  /** The run is stopped as unsafe (a command left a process running, or the store's mode could not be shown): called once with why. File tools are refused from then on. */
  /** the grants the store reported at launch: with `git` the store does not watch for nested repositories, and margin-cli does not stop a run for one */
  grants?: readonly string[];
  onUnsafe(reason: string, gitDanger?: boolean): void;
  /** why the run was stopped as unsafe, or null */
  unsafe(): string | null;
  /** True while the store still reports its headless mode with survivor reports (asked again after a 403: its token or its mode may have changed) */
  recheckMode(): Promise<boolean>;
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

// the store's flagged paths, named in the refusal; five at most, then a count. Null when none.
function namedPaths(paths: { path: string; dir: string }[]): string {
  const named = paths.slice(0, 5).map((entry) => entry.path).join(", ");

  return `${named}${paths.length > 5 ? `, and ${paths.length - 5} more` : ""}`;
}

function outsideText(paths: { path: string; dir: string }[]): string | null {
  if (!paths.length) return null;
  const named = namedPaths(paths);

  return `Not run: the command names path(s) outside your working folder: ${named}. Nobody is here to approve them. Use only paths inside your working folder; to write file contents use the write_file tool, not a shell heredoc.`;
}

/** What the guard flagged, in plain words, for the person's question. Null when nothing was flagged. */
function flaggedText(live: readonly string[], answer: GuardVerdict): string | null {
  const parts: string[] = [];

  if (answer.paths.length) parts.push(`it names path(s) outside your working folder: ${namedPaths(answer.paths)}`);

  if (live.length) parts.push(`it names the live Margin data: ${[...new Set(live)].join(", ")}`);

  if (answer.verdict === "blocked") parts.push(answer.blocked.length ? `it reaches Margin's private data (other chats, memory): ${answer.blocked.join(", ")}` : "it reaches Margin's private data (other chats, memory)");

  if (!parts.length && answer.verdict !== "allow") parts.push("the guard flagged it as reaching outside your working folder");

  return parts.length ? `${parts.join("; ")}.` : null;
}

/** The shell's `execute`: one call through the gate. `loopGuard` and `budget` are the run's own, shared with the other tools. */
export function createShellRunner(env: ShellEnv, loopGuard: LoopGuard, budget: MemoryBudget): (call: ToolCall, signal?: AbortSignal, pauseTimeout?: () => () => void) => Promise<ToolResult> {
  const now = env.now ?? Date.now;
  const gitGranted = env.grants?.includes("git") === true;

  return async (call, signal, pauseTimeout) => {
    const started = now();
    const done = (result: ToolResult, fields: Partial<ShellEvent> & { refusal: ShellRefusal | null }): ToolResult => {
      env.emit({ event: "shell", exitCode: null, fenceRefused: false, id: call.id, outputChars: result.content.length, nested: null, outputSha256: sha256(result.content), ran: false, survivors: null, seconds: Math.round((now() - started) / 10) / 100, timedOut: false, ...fields });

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

    // with nobody present (no approval gate) this is the end of it; with a person, the guard's flags go into the question instead (below)
    if (live.length && !env.approval) return refuse(`Blocked: ${[...new Set(live)].join(", ")} is the owner's live Margin data, which margin-cli never reads or writes. Do not try another way around this.`, "live-path");

    const verdict = loopGuard.check(SHELL_TOOL, argsJson);

    if (verdict.action === "stop") env.onLoopStop?.();

    if (verdict.action !== "run") return refuse(REPEAT_BLOCKED_MESSAGE(SHELL_TOOL, verdict.action === "block" ? verdict.times : 3), "repeat");

    const answer = await env.store.folderGuard(env.conversationId, SHELL_TOOL, { command }, env.startFolder, call.id);

    if (answer === null) {
      // 409: the store refuses this folder (a process or a nested repository from an earlier command): the run cannot go on
      const refused = env.store.folderRefusal();

      if (refused !== null) env.onUnsafe(`the store refuses this folder: ${refused}`, !gitGranted);

      return refuse(`Not run: ${unansweredReason(SHELL_TOOL)}`, "guard-unanswered");
    }

    if (answer.verdict === "blocked" && !env.approval) return refuse(answer.reason ? `Not run: ${answer.reason}` : `Blocked: ${answer.blocked.join(", ")} is private to the chat app (it holds other chats).`, "guard-blocked");

    // "ask" with nobody present: the app would put the outside-the-folder card in front of the person; there is nobody to ask, and the answer is no
    if (answer.verdict !== "allow" && !env.approval) return refuse(outsideText(answer.paths) ?? refusalText(`${SHELL_TOOL} outside the working folder`, "approvals"), "guard-ask");

    // only a call the gate let through is ever put to the person; the wait is not part of the tool's time (the app's clock stops on a card too)
    // a yes (ask) or `all` is the only thing that sets `approved`: never the command text, never the model's output
    let approved = false;

    if (env.approval) {
      const resume = pauseTimeout?.();

      try {
        if (!(await env.approval.review(command, env.startFolder, clampedTimeout(args.timeout) ?? DEFAULT_TIMEOUT_SECONDS, signal, flaggedText(live, answer)))) return refuse(shellDeclinedText(), "declined");

        approved = true;
      } finally {
        resume?.();
      }
    }

    const overBudget = budget.charge(SHELL_TOOL, argsJson);

    if (overBudget) return refuse(overBudget, "budget");

    const run = await runFencedShell(env.store.storePorts(), { approved, command, timeout: clampedTimeout(args.timeout) }, env.conversationId, signal);
    const result: ToolResult = { content: run.output.content, durationMs: now() - started, isError: run.output.isError };

    loopGuard.record(SHELL_TOOL, argsJson, run.output.content);

    if (run.output.isError) budget.refund(SHELL_TOOL, argsJson);

    const text = run.answer?.output ?? run.output.content;
    const survivors = run.answer?.survivors;

    // after EVERY command: a process the fence could not stop is a process nobody is watching, and the file tools run unfenced in llama-server. Fail closed:
    // a store that does not say, or a stream that broke before it could, counts as a survivor.
    if (run.started && run.answer === null) env.onUnsafe("the command's output stream broke, so whether a process was left running is not known");
    else if (run.answer !== null && survivors === undefined) env.onUnsafe("the store did not say whether the command left a process running");
    else if (survivors !== undefined && survivors > 0) env.onUnsafe(`${survivors} process(es) still running after the command`);

    // a nested repository or a gitlink: code of the model's choosing that a plain `git status` at the top would run outside every fence. Same as a survivor.
    // With the `git` grant the owner chose git as in their terminal (and reviews the commands): the store does not look, and neither does this.
    if (!gitGranted && run.answer !== null && run.answer.nested === true) env.onUnsafe("a nested git repository or submodule link appeared during the command (the store refuses the folder from now on)", true);
    else if (!gitGranted && run.answer !== null && run.answer.nested === undefined) env.onUnsafe("the store did not say whether the command introduced a nested git repository");

    // the store refused the folder itself: a process or a nested repository from an earlier command (409): the run cannot go on
    if (run.status === 409) env.onUnsafe("the store refuses this folder: a process or a nested repository from an earlier command", !gitGranted);

    if (run.status === 403 && !(await env.recheckMode())) env.onUnsafe("the store no longer reports its headless shell mode");

    env.emit({
      event: "shell",
      exitCode: run.answer?.exit_code ?? null,
      fenceRefused: run.answer?.fence_refused === true,
      id: call.id,
      nested: run.answer?.nested ?? null,
      outputChars: text.length,
      outputSha256: sha256(text),
      ran: run.started,
      refusal: run.refusal === null ? null : storeRefusal(run.refusal),
      seconds: Math.round((now() - started) / 10) / 100,
      survivors: survivors ?? null,
      timedOut: run.answer?.timed_out === true,
    });

    return result;
  };
}
