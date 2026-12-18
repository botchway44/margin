// The notebook tools (services/notebook.service.ts executeNotebookTool): the request and the words come from the core, the read goes to the store.
import { formatNotebookReply, toNotebookRequest, type NotebookToolName } from "@margin/agent-core";
import { isRecord, type JsonObject } from "../json.js";
import { StoreClient, StoreError } from "../store-client.js";
import type { ToolOutput } from "@margin/agent-core";

export async function runNotebookTool(store: StoreClient, tool: NotebookToolName, args: JsonObject, conv: string, signal?: AbortSignal): Promise<ToolOutput> {
  const built = toNotebookRequest(tool, args, conv);

  if ("error" in built) return { content: built.error, isError: true };

  try {
    const reply = await store.notebook(built.query, signal);

    return { content: formatNotebookReply(tool, isRecord(reply) ? reply : {}), isError: false };
  } catch (error) {
    if (error instanceof StoreError && error.status > 0) return { content: `Notebook: ${error.message}`, isError: true };

    if (error instanceof Error && error.name === "AbortError") throw error;

    return { content: `Notebook error: ${(error instanceof Error ? error.message : String(error))}`, isError: true };
  }
}
