// Records every model request: the `request` event (hash, estimated size, counts) and, with --dump-requests, the whole body as a file.
import { COMPACTION } from "@margin/agent-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EventSink } from "./events.js";
import { sha256, stableStringify } from "./hash.js";
import type { RequestRecorder } from "./inference.js";
import { bodyJson, type ChatRequestBody } from "./request-builder.js";

export function createRecorder(sink: EventSink, dumpDir?: string): RequestRecorder & { count(): number } {
  let count = 0;

  if (dumpDir) mkdirSync(dumpDir, { recursive: true });

  return {
    count: () => count,
    record(body: ChatRequestBody): void {
      count++;

      const json = bodyJson(body);
      const text = stableStringify(json);
      let file: string | undefined;

      if (dumpDir) {
        file = join(dumpDir, `request-${String(count).padStart(3, "0")}.json`);
        writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
      }

      sink.emit({
        event: "request",
        messages: body.messages.length,
        sha256: sha256(text),
        tools: body.tools?.length ?? 0,
        estimatedTokens: Math.ceil(text.length / COMPACTION.CHARS_PER_TOKEN),
        ...(file ? { file } : {}),
      });
    },
  };
}
