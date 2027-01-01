// `margin-cli ask`: one user turn through the harness loop with the v1 tools, the way the app runs a send:
// the auto-compaction check, the user message, the loop (model call, tool calls, repeat), the saved messages, the after-reply hooks.
import { StallGuard } from "./stall-guard.js";
import { createTrace } from "./trace.js";
import { createHarness, DEFAULT_TOOL_TIMEOUT_MS, type HarnessEvent, type Tool } from "@ggml-org/llama-harness";
import { MessageRole, MessageType, sliceAtLastCompaction } from "@margin/agent-core";
import { resolve } from "node:path";
import { checkLiveShell, LIVE_ALL_WARNING } from "./live-shell-rules.js";
import { ChatWriter } from "./chat-writer.js";
import { modelFields } from "./store-docs.js";
import { compactBranch, shouldCompact, type CompactionSettings } from "./compaction.js";
import { type AnswerEvent, type CliEvent, type EventSink, type RunStartEvent, SHELL_NOT_COVERED, SHELL_TIMEOUT_CAP } from "./events.js";
import { isInsideFolder, LiveRefusal, real, refuseWorkingFolder } from "./guard.js";
import { ignoredSettings } from "./run-options.js";
import { createMidRun } from "./midrun.js";
import { afterReply, type HookTasks } from "./hooks.js";
import { createCliInference } from "./inference.js";
import { HeldPins } from "./pins.js";
import { chatTitle } from "./title.js";
import type { JsonObject } from "./json.js";
import { readNotes } from "./notes.js";
import { createRecorder } from "./recorder.js";
import type { ChatContext, RequestBuilder } from "./request-builder.js";
import type { StoreClient } from "./store-client.js";
import { createRunTools, type ToolOptions, v1Definitions } from "./tools/index.js";
import { needFor, refusalText, unknownToolName } from "./tools/refusal.js";
import { SHELL_TOOL } from "./tools/shell.js";
import { grantWarnings } from "./grants.js";
import { hasTopGit, MODEL_MADE_GIT, NESTED_WARNING } from "./shell-folder.js";
import { assertShellReady, cleanupShell, modeIsSafe, newShellRunState, openShellFolder, type ShellRunState } from "./shell-run.js";
import type { ApprovalGate, ApprovalSummary, ShellApprovalMode } from "./approval.js";
import { ensureProject } from "./workspace.js";
import { folderReach, runFolders } from "./folder-reach.js";

/** The shell gets 15 minutes before the loop stops waiting, as the app gives it (utils/tool-timeout.ts); the store's own timeout (280 s at most) ends a command long before. */
const SHELL_TOOL_TIMEOUT_MS = 15 * 60_000;

/** Stops the run: the first reason is kept, and the run's signal aborts so the harness ends and the cleanup runs. */
function unsafe(state: ShellRunState, reason: string, gitDanger: boolean): void {
  state.unsafe ??= reason;
  state.gitDanger ||= gitDanger;
  state.abort.abort();
}

function shellStart(approval: "ask" | "all" | "auto", startFolder: string, grants: string[]): NonNullable<RunStartEvent["shell"]> {
  return { approval, approvalAllowlist: 0, grants, fence: "headless", network: false, startFolder, timeoutCap: SHELL_TIMEOUT_CAP };
}

export interface AskDeps {
  /** the memory role: messages, pins, notebook, memory, prefs, outputs and the file tools' folder guard (the live store in a live chat) */
  store: StoreClient;
  /**
   * the executor role: the shell's mode, folder guard, stream, jobs and opened folder. Left out, it is `store` (own-store and stack modes: one store, byte for byte as
   * before). A live chat with `--tools shell` gives the sidecar's client here: the live store is never asked to run or open anything.
   */
  executor?: StoreClient;
  modelUrl: string;
  modelName?: string;
  builder: RequestBuilder;
  conversationId: string;
  question: string;
  /** the date `get_datetime` answers with (`--date`; the clock when none) */
  clock: () => Date;
  /** the owner's live folders (guard.ts liveFolders) */
  live: readonly string[];
  /** a live chat that was started with `--shell-approval all --i-understand-live-shell` (set in process by `chat`) */
  liveShellUnderstood?: boolean;
  /** the second working folder: `--folder DIR`, else the folder margin-cli was started in; `--no-cwd` takes it away (only the chat's own folder is reachable) */
  folder: { flag: string | null; noCwd: boolean; cwd: string };
  /** where a warning goes (a cleanup that failed while the run was already failing) */
  warn?: (text: string) => void;
  home: string | null;
  /** the model's window in tokens and where it came from */
  window: { tokens: number; source: "flag" | "props" };
  /** the compaction the settings (and `--threshold`) ask for; null: compaction is off */
  compaction: CompactionSettings | null;
  /** the `run_start` event, without what only this run knows (the folder, the tools, the window) */
  runStart: RunStartEvent;
  maxTurns: number;
  /** which tools are offered (`--tools`, `--no-search-chats`) */
  toolOptions: ToolOptions;
  settings: JsonObject;
  /** `--tools shell`: how commands are approved (`auto`: the gate alone; `ask` and `all`: the gate, then the person) */
  shellApproval?: { mode: ShellApprovalMode; gate: ApprovalGate | null };
  /** `--workspace`: the project a new chat is made in */
  workspace?: string;
  dumpDir?: string;
  /** `--trace`: a file that gets every turn with the model's reasoning (trace.ts) */
  tracePath?: string;
  sink: EventSink;
  signal?: AbortSignal;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

export interface AskResult {
  answer: string;
  exit: string;
  turns: number;
  toolCalls: number;
  /** compactions that failed in this run (it went on without them) */
  compactionFailed: number;
  /** `--tools shell`: what was asked about commands in this run */
  shellApprovals?: ApprovalSummary;
  /** `--tools shell`: a top-level `.git` exists after the run in a folder that had none before it (the model made it): the owner must not run git there */
  modelMadeGit?: true;
}

/** True when `folder` is, holds or lies in the store's data folder (the chat's own folder inside it is fine: this is only for the second folder). */
async function sharesStoreData(store: StoreClient, conv: string, folder: string): Promise<boolean> {
  const dataDir = (await store.memory(conv, null)).dataDir;

  return dataDir !== null && (isInsideFolder(folder, dataDir) || isInsideFolder(dataDir, folder));
}

/**
 * One ask. With the shell on, the store's opened folder is set for the run and ALWAYS cleared after it (and any command still running stopped), whether the
 * run ended, threw or was aborted: the folder decides where a command may write, and nothing may keep it open for the next caller of this store.
 */
export async function runAsk(deps: AskDeps): Promise<AskResult> {
  // the live store's opened folder and shell routes are ONE global shared with the app: no command runs there, only in a store of its own (the sidecar)
  if (deps.store.isLive && deps.toolOptions.shell) {
    if (deps.executor === undefined) throw new LiveRefusal("--tools shell does not run in the live store: use --own-store for coding with the shell");

    if (deps.executor === deps.store || deps.executor.isLive || deps.executor.url === deps.store.url) throw new LiveRefusal("the shell's executor is the live store itself: commands run only in a store of their own");

    checkLiveShell({ approval: deps.shellApproval?.mode, folder: deps.folder.flag ?? undefined, noCwd: deps.folder.noCwd, understood: deps.liveShellUnderstood === true });
  }

  if (!deps.toolOptions.shell) return runAskInner(deps, null);

  const state = newShellRunState();
  const executor = deps.executor ?? deps.store;
  let result: AskResult;

  try {
    result = { ...(await runAskInner(deps, state)), ...(deps.shellApproval?.gate ? { shellApprovals: deps.shellApproval.gate.summary() } : {}) };
  } catch (error) {
    // only a folder THIS run opened is this run's to close: another run's folder (the store refused to open ours) is left alone
    if (state.opened) await cleanupShell(executor, deps.conversationId).catch((failed: Error) => deps.warn?.(`margin-cli: ${failed.message}\n`)); // the run's own error is the one thrown

    throw error;
  }

  await cleanupShell(executor, deps.conversationId);

  const madeGit = state.startFolder !== null && state.gitBefore === false && hasTopGit(state.startFolder);

  if (madeGit) deps.warn?.(`margin-cli: ${MODEL_MADE_GIT}\n`);

  // a command left something running: the run was stopped as soon as it was known, the folder is closed, and this is not a clean run
  if (state.unsafe !== null) throw new Error(`the run was stopped: ${state.unsafe}${state.gitDanger ? `. ${NESTED_WARNING}` : ""}${madeGit && !state.gitDanger ? `. ${MODEL_MADE_GIT}` : ""}`);

  return madeGit ? { ...result, modelMadeGit: true } : result;
}

async function runAskInner(deps: AskDeps, shellState: ShellRunState | null): Promise<AskResult> {
  // with the shell, a command that leaves a process behind stops the run: the run's own signal is joined with the caller's
  const signal = shellState ? (deps.signal ? AbortSignal.any([deps.signal, shellState.abort.signal]) : shellState.abort.signal) : deps.signal;
  const { store, sink } = deps;
  const now = deps.now ?? Date.now;
  store.notice = (notice) => sink.emit({ command: "ask", data: { notice }, event: "info" });
  const writer = new ChatWriter(store, deps.conversationId, (notice) => sink.emit({ command: "ask", data: { notice }, event: "info" }));
  const tasks: HookTasks = { pending: [] };
  const failures = { count: 0 };
  const existing = await writer.conversation();
  const chatName = existing?.name ?? chatTitle(deps.question, deps.settings);

  // two working folders, both with no prompt: the chat's own folder in the store (what the app gives every chat; the note and the relative paths use it)
  // and the folder margin-cli was started in (or --folder), unless --no-cwd removes it
  const stored = existing ? await store.conversationCwd(deps.conversationId) : undefined;
  const flagged = deps.folder.flag ? resolve(deps.folder.flag) : null;
  const currentSource: "flag" | "cwd" | "none" = deps.folder.noCwd ? "none" : flagged ? "flag" : "cwd";
  const current = deps.folder.noCwd ? null : (flagged ?? deps.folder.cwd);

  // --folder was judged once in cli.ts, before anything was sent; the folder margin-cli was started in is judged here
  if (current && !flagged) refuseWorkingFolder(current, "the current folder", deps.live, deps.home);

  if (current && (await sharesStoreData(store, deps.conversationId, current))) throw new LiveRefusal(`the current folder ${current} is, holds or lies in the store's own data folder: name a project folder, or pass --no-cwd`);

  // the shell's own checks, before anything is written to the store: the folder rule, the folder's layout on its real path, the store's mode
  const executor = deps.executor ?? store;
  const mode = shellState ? await assertShellReady(executor, deps.folder, current) : null;

  // a sidecar has never seen this chat (it lives in the live store only): it needs the chat's folder to run a command for it, and no chat rows
  if (shellState && executor !== store) await executor.chatFolder(deps.conversationId);
  const grants = mode?.grants ?? [];

  deps.shellApproval?.gate?.setGrants(grants);

  for (const line of grantWarnings(grants)) deps.warn?.(`margin-cli: ${line}\n`);

  // a new chat is made as the app makes one: the root, the working-directory note, a name from its first message
  // (C-502: the note names the folder margin-cli works in, --folder or where it was started, so the model knows where it is; only --no-cwd leaves the chat's own folder)
  if (!existing) {
    const system = deps.settings.systemMessage;

    await writer.start({ home: deps.home, name: chatName, noteFolder: current ? real(current) : undefined, systemPrompt: typeof system === "string" ? system : undefined, timestamp: now(), workspaceId: deps.workspace ? await ensureProject(store, deps.workspace) : undefined });
  }

  const ownFolder = await store.chatFolder(deps.conversationId);
  const folder = stored ?? ownFolder;

  const window = deps.window.tokens;
  const held = new HeldPins(store, now);

  await held.ensure(deps.conversationId);

  let notes = await readNotes(store, deps.conversationId, window, current ? real(current) : undefined);
  const context: ChatContext = { conversationId: deps.conversationId, notes, pinned: held.block(deps.conversationId), pinsBuiltAt: held.builtAt(deps.conversationId), settings: deps.settings, windowTokens: window };
  let branch = await writer.branch();

  // nearly full: compact first, so this message starts from a summary instead of failing with "exceeds the available context size"
  if (deps.compaction && shouldCompact(branch, notes.text.length + notes.folderText.length, deps.question.length, deps.compaction).fire) {
    branch = await compactBranch({ builder: deps.builder, chatName, context, failures, held, settings: deps.compaction, signal, sink, store, writer }, branch);
    notes = await readNotes(store, deps.conversationId, window, current ? real(current) : undefined);
    Object.assign(context, { notes, pinned: held.block(deps.conversationId), pinsBuiltAt: held.builtAt(deps.conversationId) });
  }

  // the user's message carries what changed in the pins since the model was last told (stage 5 of a send)
  const note = await held.takeDelta(deps.conversationId, branch);

  branch = [...branch, await writer.append({ content: deps.question, role: MessageRole.USER, timestamp: now(), type: MessageType.TEXT, ...note })];

  // the shell: the store opens the folder commands start in and may write; it is set, and read back, before the model is asked anything
  const shellFolder = shellState ? await openShellFolder(executor, current, shellState) : null;
  const definitions = await v1Definitions(deps.modelUrl, deps.toolOptions, deps.fetchImpl);

  for (const ignored of ignoredSettings(deps.settings)) sink.emit(ignored);

  const approval = deps.settings.toolApproval;

  if (shellFolder !== null && (approval === "all" || approval === "ask")) {
    sink.emit({ event: "setting_ignored", setting: "toolApproval", value: approval, why: "margin-cli decides shell approvals with --shell-approval and runs the shell only inside the working folder; the saved level is not used" });
  }

  // every folder the chat has: the start folder and the project's `always` folders are open to the file tools, the `ask` ones are asked about in the terminal
  const reach = folderReach(notes.folderList, current);
  const startFolder = shellFolder === null ? null : (shellFolder.path ?? folder);

  sink.emit({
    ...deps.runStart,
    ...(shellFolder === null ? {} : { notCovered: [...deps.runStart.notCovered, ...SHELL_NOT_COVERED],
      warnings: [...(deps.shellApproval?.mode === "all" && deps.liveShellUnderstood ? [LIVE_ALL_WARNING] : []), ...(deps.shellApproval?.mode === "all" ? ["shell approvals: ALL (every command runs without asking and can read and write anywhere on this Mac that macOS allows, Margin's own data included; the network, sudo and signalling other processes stay closed)"] : []), ...grantWarnings(grants)], shell: shellStart(deps.shellApproval?.mode ?? "auto", startFolder ?? folder, grants) }),
    folders: { chat: { path: folder, source: "chat-folder" }, current: { path: current, source: currentSource }, list: runFolders({ chat: folder, current: current ? real(current) : null, currentSource, entries: reach.entries }) },
    tools: { groups: [...(deps.toolOptions.write ? ["v1", "files-write"] : ["v1"]), ...(deps.toolOptions.shell ? ["shell"] : [])], offered: definitions.map((d) => d.function.name), searchChats: deps.toolOptions.searchChats },
    window: { source: deps.window.source, tokens: window },
  });

  // after a mid-run compaction the model has lost its old results, and reading them again is recovery, not a stall (stall-guard.ts)
  const stall = new StallGuard();
  const watched: EventSink = { emit: (event) => { if (event.event === "compaction") stall.reset(); sink.emit(event); } };
  const midRun = createMidRun({ failures, fetchImpl: deps.fetchImpl, modelName: deps.modelName, modelUrl: deps.modelUrl, notes: () => notes, signal, sink: watched, settings: deps.settings, store, threshold: deps.compaction?.threshold ?? null, windowTokens: window });
  const tools: Tool[] = createRunTools(definitions, { onLoopStop: () => { loopStopped = true; }, allowedLiveRoot: store.isLive ? ownFolder : null, clock: deps.clock, compact: (planned) => midRun.requestCompaction(deps.conversationId, planned), live: deps.live, write: deps.toolOptions.write, conversationId: deps.conversationId, fetchImpl: deps.fetchImpl, folder, extraRoots: reach.open, askFolders: reach.ask, askPerson: deps.shellApproval?.gate ? (tool, target, asked, askSignal) => deps.shellApproval?.gate?.reviewFolder(tool, target, `${asked.label}: ${asked.path}`, askSignal) ?? Promise.resolve(false) : null, home: deps.home, modelUrl: deps.modelUrl, notes, shell: startFolder === null || shellState === null ? null : { approval: deps.shellApproval?.gate ?? null, conversationId: deps.conversationId, emit: (event) => sink.emit(event), home: deps.home, live: deps.live, grants, onUnsafe: (reason, gitDanger) => unsafe(shellState, reason, gitDanger === true), recheckMode: async () => modeIsSafe(await executor.shellMode()), startFolder, store: executor, unsafe: () => shellState.unsafe }, store });
  const recorder = createRecorder(sink, deps.dumpDir);
  const inference = createCliInference({ builder: deps.builder, context, fetchImpl: deps.fetchImpl, midRun, modelUrl: deps.modelUrl, model: deps.modelName, onFirstToken: store.isLive ? () => sink.emit({ command: "ask", data: { firstToken: true }, event: "info" }) : undefined, recorder });
  const messages = deps.builder.normalize({ ...context, branch: sliceAtLastCompaction(branch) });
  let answer = "";
  let exit = "error";
  let toolCalls = 0;
  // the repeat guard's third block in a row: the run ends after this step with exit "loop" (the app: loopStopped, then `interrupted`)
  let loopStopped = false;
  // 25 results in a row that this run has already seen (stall-guard.ts): exit "stalled"
  let stalled = false;
  let lastText = "";
  let turns = 0;
  let promptN = 0;
  let predictedN = 0;
  const started = now();

  const trace = createTrace(deps.tracePath, now);
  // the path the server reported for the reply being written (a `model` event comes with a reply's first chunk); a message with none records none
  let modelPath: string | undefined;

  for await (const event of createHarness(inference).run(messages, tools, signal, { interrupted: () => loopStopped || stalled, interruptedResult: () => (loopStopped ? "Not run: the run was stopped because the model kept repeating the same call." : "Not run: the run was stopped because the model kept getting results it had already seen."), maxTurns: deps.maxTurns, ...(deps.toolOptions.shell ? { toolTimeoutMs: (call) => (call.function.name === SHELL_TOOL ? SHELL_TOOL_TIMEOUT_MS : DEFAULT_TOOL_TIMEOUT_MS) } : {}) })) {
    trace.write(event);

    if (event.type === "turn_start") turns = event.turn;

    if (event.type === "tool_call") toolCalls++;

    if (event.type === "model") modelPath = event.model;

    // the app saves each message as the run goes, so the notebook and the search read the chat as it stands (a tool that reads the chat sees this very step)
    if (event.type === "message") {
      await writer.append({ content: event.content, role: MessageRole.ASSISTANT, timestamp: now(), type: MessageType.TEXT, ...modelFields(modelPath), ...(event.toolCalls ? { toolCalls: JSON.stringify(event.toolCalls) } : {}) });

      if (event.content.trim()) lastText = event.content;

      if (event.final) {
        answer = event.content;
        promptN = event.timings?.prompt_n ?? 0;
        predictedN = event.timings?.predicted_n ?? 0;
      }
    }

    if (event.type === "tool_result" && event.skipped !== true && stall.record(event.toolCall.function.name, event.result.content)) stalled = true;

    if (event.type === "tool_result") await writer.append({ content: toolText(event), role: MessageRole.TOOL, timestamp: now(), toolCallId: event.toolCall.id, type: MessageType.TEXT });

    if (event.type === "done") exit = event.reason === "interrupted" ? (loopStopped ? "loop" : stalled ? "stalled" : event.reason) : event.reason;

    if (event.type === "error") exit = `error: ${event.error.message}`;

    const note = describe(event);

    if (note) sink.emit(note);
  }

  trace.close();

  // a run the guard stopped has no final reply: what the model last wrote is the answer
  if ((exit === "loop" || exit === "stalled") && !answer) answer = lastText;

  const final: AnswerEvent = { event: "answer", exit, final: exit === "complete", ms: now() - started, predictedN, promptN, text: answer };

  sink.emit(final);
  await afterReply(store, deps.conversationId, await writer.branch(), sink, tasks);
  await Promise.all(tasks.pending);

  return { answer, compactionFailed: failures.count, exit, toolCalls, turns };
}

/** What the tool message holds: the tool's text, or the refusal when the harness found no such tool. */
function toolText(event: Extract<HarnessEvent, { type: "tool_result" }>): string {
  const name = event.toolCall.function.name;

  return unknownToolName(event.result.content) === null ? event.result.content : refusalText(name, needFor(name));
}

/** The CLI event for one harness event. */
function describe(event: HarnessEvent): CliEvent | null {
  if (event.type === "tool_call") {
    return { arguments: event.toolCall.function.arguments, event: "tool_call", id: event.toolCall.id, name: event.toolCall.function.name };
  }

  if (event.type === "tool_result") {
    const refused = unknownToolName(event.result.content) !== null;
    const content = toolText(event);

    return { chars: content.length, event: "tool_result", id: event.toolCall.id, isError: event.result.isError === true || refused, name: event.toolCall.function.name, refused };
  }

  return null;
}
