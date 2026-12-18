// The command line: parses the arguments, runs the command, prints JSON lines. Everything the commands need from outside (output, the request
// builder, the way to wait for a stop signal) comes in through `CliDeps`, so a test runs the same code without a terminal.
import { homedir } from "node:os";
import { Flags, parseArgs, UsageError, type FlagSpec } from "./args.js";
import { runAsk } from "./ask.js";
import { defaultCompaction, type CompactionSettings } from "./compaction.js";
import { ConsolidationRefused, runConsolidate } from "./consolidate.js";
import { jsonLines, type EventSink, type RunStartEvent } from "./events.js";
import { liveFolders, LiveRefusal, refuseInside, refuseLiveUrl } from "./guard.js";
import { readTurns, runIngest } from "./ingest.js";
import { createRealBuilder } from "./real-builder.js";
import type { RequestBuilder } from "./request-builder.js";
import { clockFor, loadSettings } from "./run-options.js";
import { readSeedFile, seedChats } from "./seed.js";
import { startStack } from "./stack.js";
import { StoreClient, StoreError } from "./store-client.js";
import { flagRefusal } from "./tools/refusal.js";
import { versions } from "./versions.js";

export const EXIT: Record<"ok" | "failed" | "usage" | "refused", number> = { failed: 1, ok: 0, refused: 4, usage: 2 };

const SPECS: Record<string, FlagSpec> = {
  ask: { "conv": "string", "date": "string", "dump-requests": "string", "folder": "string", "max-turns": "number", "model": "string", "model-name": "string", "question": "string", "settings": "string", "store": "string", "threshold": "number", "tools": "string", "window": "number" },
  consolidate: { approved: "boolean", store: "string", "wait-seconds": "number" },
  ingest: { conv: "string", file: "string", name: "string", "preserve-steps": "number", "preserve-tokens": "number", settings: "string", start: "number", store: "string", threshold: "number", window: "number" },
  seed: { file: "string", store: "string" },
  stack: { model: "string", port: "number", repo: "string", "summary-url": "string" },
};

export interface CliDeps {
  out(text: string): void;
  err(text: string): void;
  /** Tests pass a builder here; the bin leaves it out and gets the app's own (real-builder.ts). */
  builder?: RequestBuilder;
  /** `stack` waits here until it is told to stop (SIGTERM, SIGINT). */
  untilStopped(): Promise<void>;
  signal?: AbortSignal;
  /** the owner's live folders; tests give a fake list so the real ones are never touched */
  liveFolders?: string[];
  fetchImpl?: typeof fetch;
}

function runStart(command: string, flags: Flags, extra: Partial<RunStartEvent> = {}): RunStartEvent {
  return { cli: "margin-cli", command, event: "run_start", flags: flags.entries(), versions: versions(), ...extra };
}

function compactionFrom(flags: Flags, window: number): CompactionSettings {
  const settings = defaultCompaction(window, flags.number("threshold"));
  const threshold = settings.threshold;

  if (!(threshold > 0 && threshold <= 1)) throw new UsageError("--threshold must be above 0 and at most 1");

  if (!(window > 0)) throw new UsageError("--window must be a positive number of tokens");

  return { ...settings, preserveSteps: flags.number("preserve-steps") ?? settings.preserveSteps, preserveTokens: flags.number("preserve-tokens") ?? settings.preserveTokens };
}

async function builderFor(store: StoreClient, deps: CliDeps): Promise<RequestBuilder> {
  return deps.builder ?? createRealBuilder({ principles: await store.defaultPrinciples() });
}

async function ask(flags: Flags, deps: CliDeps, sink: EventSink): Promise<number> {
  const tools = flags.string("tools") ?? "v1";

  if (tools !== "v1") {
    deps.err(`${flagRefusal(tools)}\n`);

    return EXIT.usage;
  }

  const store = new StoreClient(flags.require("store"));
  const modelUrl = flags.require("model");

  refuseLiveUrl(modelUrl, "the model");

  const live = deps.liveFolders ?? liveFolders();

  for (const [flag, what] of [["folder", "--folder"], ["dump-requests", "--dump-requests"]] as const) {
    const path = flags.string(flag);

    if (path) refuseInside(path, what, live);
  }

  const builder = await builderFor(store, deps);
  const clock = clockFor(flags.string("date"));
  const settings = await loadSettings(store, flags.string("settings"));

  const window = flags.number("window");

  sink.emit(runStart("ask", flags, { model: { url: modelUrl }, store: { build: await store.build(), url: store.url } }));

  const result = await runAsk({
    builder,
    clock,
    compaction: window === undefined ? null : compactionFrom(flags, window),
    conversationId: flags.require("conv"),
    dumpDir: flags.string("dump-requests"),
    fetchImpl: deps.fetchImpl,
    folder: flags.string("folder") ?? null,
    home: homedir(),
    live,
    maxTurns: flags.number("max-turns") ?? 20,
    modelName: flags.string("model-name"),
    modelUrl,
    question: flags.require("question"),
    settings,
    signal: deps.signal,
    sink,
    store,
  });

  sink.emit({ event: "run_end", exit: result.exit, toolCalls: result.toolCalls, turns: result.turns });

  return result.exit === "complete" ? EXIT.ok : EXIT.failed;
}

async function ingest(flags: Flags, deps: CliDeps, sink: EventSink): Promise<number> {
  const store = new StoreClient(flags.require("store"));
  const builder = await builderFor(store, deps);
  const compaction = compactionFrom(flags, flags.number("window") ?? 0);
  const conv = flags.require("conv");

  sink.emit(runStart("ingest", flags, { feed: "ingest", store: { build: await store.build(), url: store.url } }));

  const result = await runIngest({
    builder,
    chatName: flags.string("name"),
    compaction,
    context: { conversationId: conv, settings: await loadSettings(store, flags.string("settings")), windowTokens: compaction.window },
    conversationId: conv,
    sink,
    store,
    turns: readTurns(flags.require("file"), flags.number("start") ?? Date.now()),
  });

  sink.emit({ event: "run_end", exit: "complete", toolCalls: 0, turns: result.turns });

  return EXIT.ok;
}

async function command(parsed: { command: string; flags: Flags }, deps: CliDeps, sink: EventSink): Promise<number> {
  const { flags } = parsed;

  if (parsed.command === "stack") {
    const stack = await startStack({ modelUrl: flags.string("model"), port: flags.number("port"), repoRoot: flags.string("repo"), summaryUrl: flags.string("summary-url") });

    sink.emit({ command: "stack", data: { dataDir: stack.dataDir, home: stack.home, pid: stack.pid, url: stack.url }, event: "info" });
    await deps.untilStopped();
    await stack.stop();

    return EXIT.ok;
  }

  if (parsed.command === "seed") {
    const store = new StoreClient(flags.require("store"));
    const done = await seedChats(store, readSeedFile(flags.require("file")));

    sink.emit({ command: "seed", data: { chats: done.chats, messages: done.messages }, event: "info" });

    return EXIT.ok;
  }

  if (parsed.command === "consolidate") {
    await runConsolidate(new StoreClient(flags.require("store")), { approved: flags.boolean("approved"), waitMs: (flags.number("wait-seconds") ?? 600) * 1000 }, sink);

    return EXIT.ok;
  }

  return parsed.command === "ask" ? ask(flags, deps, sink) : ingest(flags, deps, sink);
}

/** Runs one command line. Returns the exit code: 0 done, 1 failed, 2 usage, 4 refused. */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  const sink = jsonLines(deps.out);

  try {
    return await command(parseArgs(argv, SPECS), deps, sink);
  } catch (error) {
    if (error instanceof UsageError) {
      deps.err(`margin-cli: ${error.message}\n`);

      return EXIT.usage;
    }

    if (error instanceof LiveRefusal || error instanceof ConsolidationRefused) {
      deps.err(`margin-cli: refused: ${error.message}\n`);

      return EXIT.refused;
    }

    if (error instanceof StoreError || error instanceof Error) {
      deps.err(`margin-cli: ${error.message}\n`);

      return EXIT.failed;
    }

    throw error;
  }
}
