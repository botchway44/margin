// output_read (services/output.service.ts executeOutputTool): a piece of a long tool result the store saved whole (store/src/chatstore/digest.py).
// The page token goes along, as the app sends it: the saved text can be private.
import { formatOutputReply, toOutputRequest } from "@margin/agent-core";
import { isRecord, type JsonObject } from "../json.js";
import { StoreClient, StoreError } from "../store-client.js";
import type { ToolOutput } from "./files.js";

export async function runOutputTool(store: StoreClient, args: JsonObject, signal?: AbortSignal): Promise<ToolOutput> {
  const built = toOutputRequest(args);

  if ("error" in built) return { content: built.error, isError: true };

  const body: JsonObject = {};

  for (const [key, value] of Object.entries(built.body)) if (typeof value === "string" || typeof value === "number") body[key] = value;

  try {
    const reply = await store.call("/api/outputs/read", { body, headers: await store.uiHeaders(), signal });

    return { content: formatOutputReply(isRecord(reply) ? reply : {}), isError: false };
  } catch (error) {
    if (error instanceof StoreError && error.status > 0) return { content: `output_read: ${error.message}`, isError: true };

    if (error instanceof Error && error.name === "AbortError") throw error;

    return { content: `output_read error: ${error instanceof Error ? error.message : String(error)}`, isError: true };
  }
}
