// The command line: parses the arguments, runs the command, prints JSON lines. Everything the commands need from outside (output, the request
// builder, the way to wait for a stop signal) comes in through `CliDeps`, so a test runs the same code without a terminal.
import { homedir } from "node:os";
import { Flags, parseArgs, UsageError, type FlagSpec } from "./args.js";
import { runAsk } from "./ask.js";
import { defaultCompaction, type CompactionSettings } from "./compaction.js";
import { ConsolidationRefused, runConsolidate } from "./consolidate.js";
import { jsonLines, type EventSink, type RunStartEvent } from "./events.js";
import { LiveRefusal, refuseLiveUrl } from "./guard.js";
import { readTurns, runIngest } from "./ingest.js";
import { isRecord, parseJson, type JsonObject } from "./json.js";
import type { RequestBuilder } from "./request-builder.js";
import { readSeedFile, seedChats } from "./seed.js";
import { startStack } from "./stack.js";
import { StoreClient, StoreError } from "./store-client.js";
import { flagRefusal } from "./tools/refusal.js";
import { versions } from "./versions.js";
import { readFileSync } from "node:fs";

export const EXIT = { ok: 0, failed: 1, usage: 2, notWired: 3, refused: 4 } as const;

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
  /** The app's request builder. The shipped bin has none until the core's `buildRequest` is wired in (plan S3 / phase 2): `ask` and `ingest` then say so. */
  builder?: RequestBuilder;
  /** `stack` waits here until it is told to stop (SIGTERM, SIGINT). */
  untilStopped(): Promise<void>;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

function readSettings(path: string | undefined): JsonObject {
  if (!path) return {};

  const body = parseJson(readFileSync(path, "utf8"));

  if (!isRecord(body)) throw new UsageError(`--settings ${path} must hold a JSON object`);

  return body;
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

function needBuilder(deps: CliDeps, command: string): RequestBuilder | null {
  if (deps.builder) return deps.builder;

  deps.err(`margin-cli ${command}: the request builder is not wired into this build yet (it arrives with the agent core's buildRequest, plan slice S3/S5). stack, seed and consolidate work without it.\n`);

  return null;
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

  const builder = needBuilder(deps, "ask");

  if (!builder) return EXIT.notWired;

  const window = flags.number("window");

  sink.emit(runStart("ask", flags, { model: { url: modelUrl }, store: { build: await store.build(), url: store.url } }));

  const result = await runAsk({
    builder,
    compaction: window === undefined ? null : compactionFrom(flags, window),
    conversationId: flags.require("conv"),
    dumpDir: flags.string("dump-requests"),
    fetchImpl: deps.fetchImpl,
    folder: flags.string("folder") ?? null,
    home: homedir(),
    maxTurns: flags.number("max-turns") ?? 20,
    modelName: flags.string("model-name"),
    modelUrl,
    question: flags.require("question"),
    settings: readSettings(flags.string("settings")),
    signal: deps.signal,
    sink,
    store,
    today: flags.string("date") ?? null,
  });

  sink.emit({ event: "run_end", exit: result.exit, toolCalls: result.toolCalls, turns: result.turns });

  return result.exit === "complete" ? EXIT.ok : EXIT.failed;
}

async function ingest(flags: Flags, deps: CliDeps, sink: EventSink): Promise<number> {
  const store = new StoreClient(flags.require("store"));
  const builder = needBuilder(deps, "ingest");

  if (!builder) return EXIT.notWired;

  const compaction = compactionFrom(flags, flags.number("window") ?? 0);
  const conv = flags.require("conv");

  sink.emit(runStart("ingest", flags, { feed: "ingest", store: { build: await store.build(), url: store.url } }));

  const result = await runIngest({
    builder,
    chatName: flags.string("name") ?? conv,
    compaction,
    context: { conversationId: conv, settings: readSettings(flags.string("settings")), today: null, windowTokens: compaction.window },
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

/** Runs one command line. Returns the exit code: 0 done, 1 failed, 2 usage, 3 request builder not wired, 4 refused. */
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
