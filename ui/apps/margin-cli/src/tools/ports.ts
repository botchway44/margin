// The model server's side of the shared tool code's network ports (@margin/agent-core `LlamaPorts`): its address and the fetch that reaches it.
import type { LlamaPorts } from "@margin/agent-core";

export function llamaPorts(modelUrl: string, fetchImpl: typeof fetch = fetch): LlamaPorts {
  const base = modelUrl.replace(/\/+$/, "");

  return { fetch: fetchImpl, llamaHeaders: () => ({ "content-type": "application/json" }), llamaUrl: (path) => `${base}${path}` };
}
