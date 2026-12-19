// Compaction in the middle of a run (stores/agentic/index.svelte.ts: MidRunCompactor, wired at :267-294 and applied before every model call): when a tool
// loop's results fill the window, the older part of the RUN is summarized in that request only, and the summary stands for it in every later call of the
// run. Nothing stored changes. The core's `MidRunCompactor` decides; this wires it to the store's summary endpoint and to margin-cli's events.
import { autoCompactFraction, COMPACTION, fitForSummary, MidRunCompactor, replyReserve, resetServerSize, tokenScale } from "@margin/agent-core";
import type { CompactionFailedEvent, EventSink } from "./events.js";
import { asNumber, asString, isRecord, parseJson } from "./json.js";
import type { MemoryNotes, StoreClient } from "./store-client.js";
import { StoreError } from "./store-http.js";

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
  /** the chat model: it writes the summary when the store leaves that to it (a 503 "the chat model is chosen to write summaries") */
  modelUrl?: string;
  modelName?: string;
  /** only tests replace it */
  fetchImpl?: typeof fetch;
}

export function createMidRun(options: MidRunOptions): MidRunCompactor {
  let before = 0;

  // a new process is a new run: no server count from before
  resetServerSize();

  const fraction = options.threshold ?? autoCompactFraction(options.settings);

  return new MidRunCompactor({
    enabled: () => fraction !== null,
    extraTokens: () => {
      const notes = options.notes();

      return Math.ceil(((notes.text.length + notes.folderText.length) / COMPACTION.CHARS_PER_TOKEN) * tokenScale());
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

      const list = Array.isArray(body) ? body : [];

      try {
        return (await options.store.summarize(list, COMPACTION.MIDRUN_PROMPT, options.signal)).summary;
      } catch (error) {
        // the store leaves the summary to the chat model (as the app does when no summary model is set up): ask it, so the run is compacted
        if (!(error instanceof StoreError) || error.status !== 503 || !options.modelUrl) throw error;

        return summarizeWithChatModel(options, list);
      }
    },
    replyTokens: () => replyReserve(options.settings),
    threshold: () => fraction ?? COMPACTION.AUTO_THRESHOLD,
    windowTokens: () => options.windowTokens,
  });
}


/** The summary written by the chat model itself: the run's older messages, then the summary instruction, one non-streamed call. */
async function summarizeWithChatModel(options: MidRunOptions, messages: unknown[]): Promise<string> {
  const send = options.fetchImpl ?? fetch;
  const response = await send(`${options.modelUrl}/v1/chat/completions`, {
    body: JSON.stringify({ max_tokens: 2048, messages: [...messages, { content: COMPACTION.MIDRUN_PROMPT, role: "user" }], model: options.modelName, stream: false }),
    headers: { "content-type": "application/json" },
    method: "POST",
    signal: options.signal,
  });

  if (!response.ok) throw new Error(`the chat model could not write the summary: HTTP ${response.status}`);

  const reply = parseJson(await response.text());
  const choices = isRecord(reply) && Array.isArray(reply.choices) ? reply.choices : [];
  const first = isRecord(choices[0]) ? choices[0] : {};
  const text = isRecord(first.message) ? asString(first.message.content) : undefined;

  if (!text?.trim()) throw new Error("the chat model wrote an empty summary");

  return text;
}
