// `--trace FILE`: what the model thought and did, turn by turn, as JSON lines: the reasoning in full, the reply, each tool call and a head of each result,
// the server's counts. The reasoning can hold private text, so the file is made owner-only and exists only when asked for. Nothing else reads it.
import { closeSync, openSync, writeSync } from "node:fs";
import type { HarnessEvent } from "@ggml-org/llama-harness";

/** How much of a tool result the trace keeps (the whole result is in the chat). */
const RESULT_CHARS = 2000;

export interface Trace {
  write(event: HarnessEvent): void;
  close(): void;
}

export function createTrace(file: string | undefined, now: () => number): Trace {
  if (!file) return { close: () => {}, write: () => {} };

  const fd = openSync(file, "a", 0o600);
  let turn = 0;
  let model: string | null = null;
  const line = (row: object) => writeSync(fd, `${JSON.stringify({ ...row, t: now() })}\n`);

  return {
    close: () => closeSync(fd),
    write: (event) => {
      if (event.type === "turn_start") {
        turn = event.turn;
        line({ event: "turn_start", turn });
      } else if (event.type === "model") {
        model = event.model;
      } else if (event.type === "message") {
        line({
          model,
          content: event.content,
          event: "message",
          final: event.final,
          reasoning: event.reasoning ?? "",
          timings: event.timings ? { cache_n: event.timings.cache_n, predicted_ms: event.timings.predicted_ms, predicted_n: event.timings.predicted_n, prompt_n: event.timings.prompt_n } : undefined,
          toolCalls: (event.toolCalls ?? []).map((c) => ({ arguments: c.function.arguments, name: c.function.name })),
          turn,
        });
      } else if (event.type === "tool_result") {
        line({ content: event.result.content.slice(0, RESULT_CHARS), event: "tool_result", isError: event.result.isError, name: event.toolCall.function.name, skipped: event.skipped, turn });
      } else if (event.type === "done") line({ event: "done", reason: event.reason });
      else if (event.type === "error") line({ error: event.error.message, event: "error" });
    },
  };
}
