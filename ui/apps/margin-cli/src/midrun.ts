// Compaction in the middle of a run (stores/agentic/index.svelte.ts: MidRunCompactor, wired at :267-294 and applied before every model call): when a tool
// loop's results fill the window, the older part of the RUN is summarized in that request only, and the summary stands for it in every later call of the
// run. Nothing stored changes. The core's `MidRunCompactor` decides; this wires it to the store's summary endpoint and to margin-cli's events.
import { autoCompactFraction, COMPACTION, fitForSummary, MidRunCompactor, tokenScale } from "@margin/agent-core";
import type { CompactionFailedEvent, EventSink } from "./events.js";
import { asNumber, asString, isRecord, parseJson } from "./json.js";
import type { MemoryNotes, StoreClient } from "./store-client.js";

export interface MidRunOptions {
  store: StoreClient;
  sink: EventSink;
  settings: Record<string, string | number | boolean | object | null | undefined>;
  windowTokens: number | null;
  /** `--threshold`, else the saved auto-compact point (`compactionAutoAt`), else 70% */
  threshold: number | null;
  notes: () => MemoryNotes;
  /** counts the compactions that failed (the run goes on without them) */
  failures: { count: number };
  signal?: AbortSignal;
}

export function createMidRun(options: MidRunOptions): MidRunCompactor {
  let before = 0;
  const fraction = options.threshold ?? autoCompactFraction(options.settings);

  return new MidRunCompactor({
    enabled: () => fraction !== null,
    extraTokens: () => {
      const notes = options.notes();

      return Math.ceil(((notes.text.length + notes.folderText.length) / COMPACTION.CHARS_PER_TOKEN) * tokenScale()) + 1500;
    },
    onEvent: (kind, data) => {
      const row = parseJson(JSON.stringify(data));
      const fields = isRecord(row) ? row : {};

      if (kind === "compaction.midrun_start") before = asNumber(fields.before) ?? 0;

      if (kind === "compaction.midrun_ok") {
        options.sink.emit({ event: "compaction", kind: "midrun", summaryChars: asNumber(fields.summaryChars) ?? 0, threshold: fraction ?? COMPACTION.AUTO_THRESHOLD, tokensAfter: asNumber(fields.after) ?? 0, tokensBefore: before, window: options.windowTokens ?? 0 });
      }

      if (kind === "compaction.midrun_failed") {
        const failed: CompactionFailedEvent = { error: asString(fields.error) ?? "unknown", event: "compaction_failed", kind: "midrun" };

        options.failures.count++;
        options.sink.emit(failed);
      }
    },
    summarize: async (messages) => {
      const window = options.windowTokens;
      const limit = Math.min(window ? Math.floor(window * 0.75) : Infinity, await options.store.summaryInputLimit());
      const fitted = Number.isFinite(limit) ? fitForSummary(messages, limit) : messages;
      const body = parseJson(JSON.stringify(fitted));

      return (await options.store.summarize(Array.isArray(body) ? body : [], COMPACTION.MIDRUN_PROMPT, options.signal)).summary;
    },
    threshold: () => fraction ?? COMPACTION.AUTO_THRESHOLD,
    windowTokens: () => options.windowTokens,
  });
}

