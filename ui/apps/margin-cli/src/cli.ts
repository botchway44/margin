// The command line: parses the arguments, runs the command, prints JSON lines. Everything the commands need from outside (output, the request
// builder, the way to wait for a stop signal) comes in through `CliDeps`, so a test runs the same code without a terminal.
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { Flags, parseArgs, UsageError, usageLine, type FlagSpec } from "./args.js";
import type { Program } from "./program.js";
import { runAsk } from "./ask.js";
import { type CompactionFlags, compactionFor } from "./compaction.js";
import { approvalSetup } from "./approval-setup.js";
import { parseGrants } from "./grants.js";
import { ConsolidationRefused, runConsolidate } from "./consolidate.js";
import { jsonLines, PARITY_NOT_COVERED, type EventSink, type RunStartEvent } from "./events.js";
import type { ChatDeps } from "./chat.js";
import type { LineReader } from "./approval-input.js";
import { runChatCommand } from "./chat-command.js";
import { liveFolders, LiveRefusal, type LiveStoreGrant, refuseInside, refuseTracePath, refuseLiveModelUrl, refuseLiveUrl, refuseWorkingFolder } from "./guard.js";
import { readTurns, runIngest } from "./ingest.js";
import { parseEffort } from "./effort.js";
import { createRealBuilder } from "./real-builder.js";
import type { RequestBuilder } from "./request-builder.js";
import { dataDir } from "./datadir.js";
import { defaultTraceFile, prepareDefaultTrace, tracesFolder } from "./trace.js";
import { clockFor, ignoredSettings, loadSettings, readWindow } from "./run-options.js";
import { readSeedFile, seedChats } from "./seed.js";
import { assertShellReady } from "./shell-run.js";
import { checkLiveShell, identifyExecutor, LIVE_ALL_WARNING } from "./live-shell-rules.js";
import { snapshotFolder } from "./snapshot.js";
import { startStack, type Stack, type StackOptions } from "./stack.js";
import { StoreClient, StoreError } from "./store-client.js";
import { toolGroups } from "./tools/refusal.js";
import { versions } from "./versions.js";

// Model turns one `ask` may take before it stops with exit "turn_limit" (a backstop only: long tasks can need 100 to 200+ turns, so the real stop for a stuck run is the repeat guard, exit "loop"). 20 stopped a multi-session question at 22 tool calls (C-507); 50 is too few for long tasks (C-508).
export const DEFAULT_MAX_TURNS = 200;

/** 5: the run finished, but a compaction failed and it went on without it (a benchmark must not take that for a clean run) */
export const EXIT: Record<"ok" | "failed" | "usage" | "refused" | "compactionFailed", number> = { compactionFailed: 5, failed: 1, ok: 0, refused: 4, usage: 2 };

const SPECS: Record<string, FlagSpec> = {
  chat: { "plain": "boolean", "conv": "string", "data-dir": "string", "effort": "string", "folder": "string", "i-understand-live-shell": "boolean", "max-turns": "number", "model": "string", "model-name": "string", "no-cwd": "boolean", "no-search-chats": "boolean", "own-store": "optional", "settings": "string", "shell-approval": "string", "shell-grant": "list", "store": "string", "threshold": "number", "tools": "string", "window": "number", "workspace": "string" },
  ask: { "conv": "string", "effort": "string", "date": "string", "dump-requests": "string", "trace": "string", "no-trace": "boolean", "folder": "string", "max-turns": "number", "model": "string", "model-name": "string", "no-cwd": "boolean", "no-search-chats": "boolean", "approval-channel": "string", "approval-timeout": "number", "question": "string", "settings": "string", "shell-approval": "string", "store": "string", "threshold": "number", "tools": "string", "window": "number", "workspace": "string" },
  consolidate: { approved: "boolean", store: "string", "wait-seconds": "number" },
  ingest: { conv: "string", file: "string", name: "string", "preserve-steps": "number", "preserve-tokens": "number", settings: "string", start: "number", store: "string", threshold: "number", window: "number", workspace: "string" },
  chats: { "data-dir": "string", folder: "string", json: "boolean", model: "string", "no-cwd": "boolean", "own-store": "optional", plain: "boolean", store: "string" },
  seed: { file: "string", store: "string" },
  snapshot: { "data-dir": "string", to: "string" },
  stack: { "background-jobs": "string", "data-dir": "string", "embedding-url": "string", keep: "boolean", model: "string", port: "number", repo: "string", "shell-grant": "list", "summary-url": "string" },
};

export interface CliDeps {
  out(text: string): void;
  err(text: string): void;
  /** Tests pass a builder here; the bin leaves it out and gets the app's own (real-builder.ts). */
  builder?: RequestBuilder;
  /** `stack` waits here until it is told to stop (SIGTERM, SIGINT, SIGHUP). */
  untilStopped(): Promise<void>;
  signal?: AbortSignal;
  /** the owner's live folders; tests give a fake list so the real ones are never touched */
  liveFolders?: string[];
  /** the name the bin was started as (program.ts); left out means margin-cli */
  program?: Program;
  /** the folder margin-cli was started in (the working folder when none is named) and the home folder; tests give their own */
  cwd?: string;
  home?: string;
  fetchImpl?: typeof fetch;
  /** where the person's answers to a shell approval are read from, and whether stdin and stdout are terminals (the bin passes the process's own) */
  stdin?: NodeJS.ReadableStream;
  stdinIsTTY?: boolean;
  stdoutIsTTY?: boolean;
  /** the terminal stream the interactive chat draws on (the bin passes process.stdout) */
  stdout?: NodeJS.WriteStream;
  /** one reader shared with `chat` (its prompt and the approvals); `ask` uses it instead of reading stdin itself */
  lineReader?: LineReader;
  /** the bin turns this on: `ask` then writes a trace of every run into <data folder>/traces/margin-cli (tests leave it off so no test writes into a home) */
  defaultTraces?: boolean;
  /** the environment the data folder is found from (MARGIN_DATA_DIR) and the live store's address (MARGIN_STORE_URL); the bin passes the process's own */
  env?: Record<string, string | undefined>;
  /** set in-process by the chat command alone (guard.ts): lets the `ask` turns it runs reach the live store at the one address it names. No flag or variable makes one. */
  liveStoreGrant?: LiveStoreGrant;
  /**
   * set in-process by the chat command alone, in a live chat with `--tools shell`: the address of the sidecar (a store of its own, started by `chat`) that runs the
   * commands. Used only when the turn's store is the live one; no flag or variable sets it.
   */
  shellSidecarUrl?: string;
  /** set with the sidecar by `chat --shell-approval all --i-understand-live-shell` alone: the turns may approve every command in the live chat (no flag of `ask` sets it) */
  liveShellUnderstood?: boolean;
  /** tests only: starts the stack (the sidecar, the own store) in place of the real one, so no process is spawned */
  startStack?: (options: StackOptions) => Promise<Stack>;
}

function runStart(command: string, flags: Flags, extra: Partial<RunStartEvent> = {}): RunStartEvent {
  return { cli: "margin-cli", command, event: "run_start", flags: flags.entries(), notCovered: PARITY_NOT_COVERED, versions: versions(), ...extra };
}

export async function builderFor(store: StoreClient, deps: CliDeps, effort?: string): Promise<RequestBuilder> {
  return deps.builder ?? createRealBuilder({ effort, principles: await store.defaultPrinciples() });
}

/** `--threshold` is a share of the window. */
function thresholdFlag(flags: Flags): number | undefined {
  const threshold = flags.number("threshold");

  if (threshold !== undefined && !(threshold > 0 && threshold <= 1)) throw new UsageError("--threshold must be above 0 and at most 1");

  return threshold;
}

function compactionFlags(flags: Flags): CompactionFlags {
  return { preserveSteps: flags.number("preserve-steps"), preserveTokens: flags.number("preserve-tokens"), threshold: thresholdFlag(flags) };
}

async function ask(flags: Flags, deps: CliDeps, sink: EventSink): Promise<number> {
  const groups = toolGroups(flags.string("tools") ?? "v1");

  if ("refusal" in groups) {
    deps.err(`${groups.refusal}\n`);

    return EXIT.usage;
  }

  if (flags.string("folder") && flags.boolean("no-cwd")) throw new UsageError("--folder names the second working folder and --no-cwd takes it away: give one");

  // the shell must never start wherever margin-cli happened to be started: a folder is named, or none is used
  if (groups.shell && !flags.string("folder") && !flags.boolean("no-cwd")) throw new UsageError("--tools shell needs --folder DIR (a git clone --no-hardlinks, or a temp folder) or --no-cwd: it never runs in the folder margin-cli was started in");

  // how commands are approved: judged before anything is sent (a mode that cannot be answered is a usage error)
  const approval = approvalSetup(flags, { err: (text) => deps.err(text), stdin: deps.stdin, stdinIsTTY: deps.stdinIsTTY, stdoutIsTTY: deps.stdoutIsTTY, lineReader: deps.lineReader, onApproveAll: deps.liveStoreGrant ? () => deps.err(`${deps.program ?? "margin-cli"}: ${LIVE_ALL_WARNING}\n`) : undefined }, sink, groups.shell);

  try {
    return await askWith(flags, deps, sink, groups, approval);
  } finally {
    approval?.close();
  }
}

async function askWith(flags: Flags, deps: CliDeps, sink: EventSink, groups: { write: boolean; shell: boolean }, approval: ReturnType<typeof approvalSetup>): Promise<number> {
  // only the chat command carries a grant (in-process): typed on a command line, `ask` never reaches the live store
  const store = new StoreClient(flags.require("store"), deps.liveStoreGrant);
  // the executor role (the shell's mode, folder guard, stream, jobs, opened folder) is the sidecar when a live chat has one; the sidecar is a store of its own, never a live port
  const executor = groups.shell && store.isLive && deps.shellSidecarUrl !== undefined ? new StoreClient(deps.shellSidecarUrl) : undefined;
  const modelUrl = flags.require("model");

  refuseLiveModelUrl(modelUrl);

  const live = deps.liveFolders ?? liveFolders();
  const dump = flags.string("dump-requests");

  if (dump) refuseInside(dump, "--dump-requests", live);

  const traces = tracesFolder(dataDir(deps.home ?? homedir(), deps.env ?? {}));
  let tracePath = flags.string("trace");

  if (tracePath && flags.boolean("no-trace")) throw new UsageError("--trace names a trace file and --no-trace turns the trace off: give one");

  if (tracePath) refuseTracePath(tracePath, "--trace", live, traces);
  else if (deps.defaultTraces && !flags.boolean("no-trace")) {
    const made = prepareDefaultTrace(traces, defaultTraceFile(traces, flags.require("conv"), new Date()));

    if (made.warning) deps.err(`margin-cli: ${made.warning}\n`);

    tracePath = made.path ?? undefined;
  }

  const folderFlag = flags.string("folder");

  // once, and before anything is sent: the folder named with --folder (the default current folder is judged in ask.ts, where it is known)
  if (folderFlag) refuseWorkingFolder(resolve(folderFlag), "--folder", live, deps.home ?? homedir());

  const asked = compactionFlags(flags);

  // only a store this tool started hands out its page token: a live store (or a tunnel to it) is never written to
  await store.identify();
  await identifyExecutor(executor);

  // the shell's checks run here, before the settings and the model are read, and again inside runAsk (so a caller of runAsk cannot skip them)
  if (groups.shell) {
    if (executor) checkLiveShell({ approval: flags.string("shell-approval"), folder: folderFlag, noCwd: flags.boolean("no-cwd"), understood: deps.liveShellUnderstood === true });

    await assertShellReady(executor ?? store, { flag: folderFlag ?? null, noCwd: flags.boolean("no-cwd") }, folderFlag ? resolve(folderFlag) : null);
  }

  const window = await readWindow(flags.number("window"), modelUrl, deps.fetchImpl);

  if (!window) throw new Error(`could not read the model's window from ${modelUrl}/props: pass --window N`);

  const settings = await loadSettings(store, flags.string("settings"));
  const builder = await builderFor(store, deps, parseEffort(flags.string("effort")));
  const result = await runAsk({
    builder,
    clock: clockFor(flags.string("date")),
    compaction: compactionFor(settings, window.tokens, asked),
    conversationId: flags.require("conv"),
    dumpDir: dump,
    executor,
    liveShellUnderstood: deps.liveShellUnderstood,
    tracePath,
    fetchImpl: deps.fetchImpl,
    folder: { noCwd: flags.boolean("no-cwd"), cwd: deps.cwd ?? process.cwd(), flag: flags.string("folder") ?? null },
    home: deps.home ?? homedir(),
    live,
    maxTurns: flags.number("max-turns") ?? DEFAULT_MAX_TURNS,
    modelName: flags.string("model-name"),
    modelUrl,
    question: flags.require("question"),
    runStart: runStart("ask", flags, { model: { url: modelUrl }, store: { build: await store.build(), url: store.url } }),
    settings,
    shellApproval: approval ? { gate: approval.gate, mode: approval.mode } : undefined,
    signal: deps.signal,
    sink,
    store,
    workspace: flags.string("workspace"),
    warn: (text) => deps.err(text),
    toolOptions: { searchChats: !flags.boolean("no-search-chats"), shell: groups.shell, write: groups.write },
    window,
  });

  sink.emit({ compactionFailed: result.compactionFailed, event: "run_end", exit: result.exit, ...(result.modelMadeGit ? { modelMadeGit: true } : {}), ...(result.shellApprovals ? { shellApprovals: { approvedAll: result.shellApprovals.approvedAll, asked: result.shellApprovals.asked, mode: result.shellApprovals.mode, remembered: result.shellApprovals.remembered } } : {}), toolCalls: result.toolCalls, turns: result.turns });

  if (result.exit !== "complete") return EXIT.failed;

  return result.compactionFailed > 0 ? EXIT.compactionFailed : EXIT.ok;
}

async function ingest(flags: Flags, deps: CliDeps, sink: EventSink): Promise<number> {
  const window = flags.number("window");

  if (window === undefined || !(window > 0)) throw new UsageError("--window must be a positive number of tokens (ingest asks no model, so there is no /props to read)");

  const asked = compactionFlags(flags);
  const store = new StoreClient(flags.require("store"));

  await store.identify();

  const settings = await loadSettings(store, flags.string("settings"));
  const compaction = compactionFor(settings, window, asked);

  if (!compaction) throw new UsageError("compaction is switched off in the saved settings (compactionAuto): pass --threshold to replay with it");

  const builder = await builderFor(store, deps, parseEffort(flags.string("effort")));
  const conv = flags.require("conv");

  for (const ignored of ignoredSettings(settings)) sink.emit(ignored);

  sink.emit({ ...runStart("ingest", flags, { feed: "ingest", store: { build: await store.build(), url: store.url } }), window: { source: "flag", tokens: window } });

  const result = await runIngest({
    builder,
    chatName: flags.string("name"),
    compaction,
    context: { conversationId: conv, settings, windowTokens: window },
    conversationId: conv,
    home: deps.home ?? homedir(),
    sink,
    store,
    turns: readTurns(flags.require("file"), flags.number("start") ?? Date.now()),
    workspace: flags.string("workspace"),
  });

  sink.emit({ compactionFailed: result.compactionFailed, event: "run_end", exit: "complete", toolCalls: 0, turns: result.turns });

  return result.compactionFailed > 0 ? EXIT.compactionFailed : EXIT.ok;
}

async function command(parsed: { command: string; flags: Flags }, deps: CliDeps, sink: EventSink): Promise<number> {
  const { flags } = parsed;

  if (parsed.command === "stack") {
    const jobs = flags.string("background-jobs") ?? "on";

    if (jobs !== "on" && jobs !== "off") throw new UsageError("--background-jobs must be on or off");

    const grants = parseGrants(flags.list("shell-grant"));
    const stack = await startStack({ backgroundJobs: jobs === "on", dataDir: flags.string("data-dir"), embeddingUrl: flags.string("embedding-url"), keep: flags.boolean("keep"), modelUrl: flags.string("model"), port: flags.number("port"), repoRoot: flags.string("repo"), shellGrants: grants, summaryUrl: flags.string("summary-url") });

    sink.emit({ command: "stack", data: { backgroundJobs: jobs, dataDir: stack.dataDir, headlessShell: stack.headlessShell, home: stack.home, pid: stack.pid, shellGrants: grants, url: stack.url }, event: "info" });
    await deps.untilStopped();
    await stack.stop();

    return EXIT.ok;
  }

  if (parsed.command === "chat") return runChatCommand(flags, deps);

  if (parsed.command === "chats") {
    // loaded only here: no other command reads the chat list code
    const { runChats } = await import("./chats/command.js");

    return runChats(flags, deps);
  }

  if (parsed.command === "snapshot") {
    const done = snapshotFolder(flags.require("data-dir"), flags.require("to"));

    sink.emit({ command: "snapshot", data: { from: done.from, to: done.to, walPages: done.walPages }, event: "info" });

    return EXIT.ok;
  }

  if (parsed.command === "seed") {
    const store = new StoreClient(flags.require("store"));

    await store.identify();

    const done = await seedChats(store, readSeedFile(flags.require("file")));

    sink.emit({ command: "seed", data: { chats: done.chats, messages: done.messages }, event: "info" });

    return EXIT.ok;
  }

  if (parsed.command === "consolidate") {
    const store = new StoreClient(flags.require("store"));

    await store.identify();
    await runConsolidate(store, { approved: flags.boolean("approved"), waitMs: (flags.number("wait-seconds") ?? 600) * 1000 }, sink);

    return EXIT.ok;
  }

  return parsed.command === "ask" ? ask(flags, deps, sink) : ingest(flags, deps, sink);
}

/** The options `chat` hands to `runChat`: `plain` comes from the environment (TERM=dumb), so a dumb terminal never sees the status line drawn or erased. */
export function chatOptions(deps: CliDeps, flags: Flags, storeUrl: string): ChatDeps {
  return {
    deps,
    live: deps.liveStoreGrant !== undefined,
    flags,
    plain: deps.env?.TERM === "dumb",
    runTurn: (argv, out, lineReader, err) => runCli(argv, { ...deps, err, lineReader, out }),
    runTurnWith: (argv, out, lineReader, err, signal) => runCli(argv, { ...deps, err, lineReader, out, signal: deps.signal === undefined ? signal : AbortSignal.any([signal, deps.signal]) }),
    storeUrl,
    write: deps.err,
  };
}

/** Runs one command line. Returns the exit code: 0 done, 1 failed, 2 usage, 4 refused. */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  const sink = jsonLines(deps.out);
  const program = deps.program ?? "margin-cli";

  try {
    if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) return help(program, deps);

    if (argv.length === 1 && argv[0] === "--version") {
      deps.out(`${program} ${versions().cli}\n`);

      return EXIT.ok;
    }

    // bare `margin` in a terminal is the chat; bare `margin-cli` and a script keep the usage
    const bareChat = argv.length === 0 && program === "margin" && deps.stdinIsTTY === true && deps.stdoutIsTTY === true;

    return await command(parseArgs(bareChat ? ["chat"] : argv, SPECS, program), deps, sink);
  } catch (error) {
    if (error instanceof UsageError) {
      deps.err(`${program}: ${error.message}\n`);

      return EXIT.usage;
    }

    if (error instanceof LiveRefusal || error instanceof ConsolidationRefused) {
      deps.err(`${program}: refused: ${error.message}\n`);

      return EXIT.refused;
    }

    if (error instanceof StoreError || error instanceof Error) {
      deps.err(`${program}: ${error.message}\n`);

      return EXIT.failed;
    }

    throw error;
  }
}

function help(program: Program, deps: CliDeps): number {
  const lines = [
    usageLine(SPECS, program),
    ...(program === "margin" ? ["", "  margin                 chat in the terminal (the same as margin chat)"] : [""]),
    `  ${program} chat            chat with Margin in the terminal`,
    `  ${program} chats           look at the chats of a store`,
    `  ${program} ask             one question, one answer as JSON lines`,
    `  ${program} stack           start a throwaway store`,
    `  ${program} seed | ingest | snapshot | consolidate   benchmark and test tools`,
    "",
  ];

  deps.out(lines.join("\n"));

  return EXIT.ok;
}
