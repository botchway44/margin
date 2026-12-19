// C-470: when the store says "the chat model is chosen to write summaries" (503, fallback), margin-cli writes the mid-run summary with the chat model
// itself, as the app does. Before, every compaction of a run failed (39 times in one run) and the run grew until the window was full.
import { MessageRole, type ApiChatMessageData } from "@margin/agent-core";
import { describe, expect, it } from "vitest";
import { createMidRun } from "../../src/midrun.js";
import { StoreError } from "../../src/store-http.js";
import type { StoreClient } from "../../src/store-client.js";

function toolLoop(steps: number, chars: number): ApiChatMessageData[] {
  const messages: ApiChatMessageData[] = [
    { content: "You are a coding assistant.", role: MessageRole.SYSTEM },
    { content: "Fix the bug.", role: MessageRole.USER },
  ];

  for (let i = 0; i < steps; i += 1) {
    messages.push({ content: "", role: MessageRole.ASSISTANT, tool_calls: [{ function: { arguments: "{}", name: "read_file" }, id: `c${i}`, type: "function" }] });
    messages.push({ content: "x".repeat(chars), role: MessageRole.TOOL, tool_call_id: `c${i}` });
  }

  return messages;
}

function setup(storeError: Error | null) {
  const events: unknown[] = [];
  const failures = { count: 0 };
  const requests: Array<{ url: string; body: { messages: Array<{ content?: string; role: string }> } }> = [];
  const store = {
    summarize: async () => {
      if (storeError) throw storeError;

      return { model: "summary", summary: "from the store" };
    },
    summaryInputLimit: async () => 1_000_000,
  } as unknown as StoreClient;
  const fetchImpl = (async (url: string, init: { body: string }) => {
    requests.push({ body: JSON.parse(init.body), url });

    return new Response(JSON.stringify({ choices: [{ message: { content: "Earlier: read eight files." } }] }), { headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const midRun = createMidRun({
    failures,
    fetchImpl,
    modelUrl: "http://127.0.0.1:9",
    notes: () => ({ folderText: "", text: "" }) as never,
    settings: {},
    sink: { emit: (event: unknown) => void events.push(event) } as never,
    store,
    threshold: null,
    windowTokens: 20_000,
  });

  return { events, failures, midRun, requests };
}

describe("mid-run summary when the store leaves it to the chat model", () => {
  it("asks the chat model for the summary and the run is compacted", async () => {
    const { failures, midRun, requests } = setup(new StoreError(503, "the chat model is chosen to write summaries"));
    const sent = toolLoop(8, 12_000);
    const out = await midRun.prepare("c", sent);

    expect(failures.count).toBe(0);
    // The older part (eight 12_000-char tool results, about 27k tokens) is bigger than the 15_000-token summary
    // window, so it is summarized in chunks first and the chunk summaries merged in the final call (C-468 D);
    // every one of those calls falls back to the chat model when the store leaves it to that (503).
    expect(requests.length).toBeGreaterThanOrEqual(3);

    for (const request of requests) {
      expect(request.url).toBe("http://127.0.0.1:9/v1/chat/completions");
      expect(request.body.messages.at(-1)?.role).toBe("user");
    }
    expect(JSON.stringify(out)).toContain("Earlier: read eight files.");
    expect(out.length).toBeLessThan(sent.length);
  });

  it("keeps using the store's own summary when it works, and fails visibly for any other error", async () => {
    const ok = setup(null);

    expect(JSON.stringify(await ok.midRun.prepare("c", toolLoop(8, 12_000)))).toContain("from the store");
    expect(ok.requests).toHaveLength(0);

    const broken = setup(new StoreError(500, "boom"));

    await broken.midRun.prepare("c", toolLoop(8, 12_000));
    expect(broken.failures.count).toBe(1);
    expect(broken.requests).toHaveLength(0);
  });
});
