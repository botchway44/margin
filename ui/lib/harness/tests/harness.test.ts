import { describe, expect, it, vi } from "vitest";
import {
  createHarness,
  INTERRUPTED_TOOL_RESULT,
  type HarnessEvent,
  type InferenceClient,
  type InferenceEvent,
  type InferenceRequest,
  type Message,
  type RunOptions,
  type Tool,
  type ToolResult,
} from "../src/index.js";

const USER: Message[] = [{ content: "hi", role: "user" }];

function callEvent(...names: string[]): InferenceEvent {
  return {
    toolCalls: names.map((name, index) => ({
      function: { arguments: "{}", name },
      id: `call_${index}`,
    })),
    type: "tool_calls",
  };
}

// a client that plays one scripted turn per request and records what it was sent
function scriptedClient(turns: Array<InferenceEvent[] | Error>) {
  const requests: InferenceRequest[] = [];
  const client: InferenceClient = {
    async *stream(request) {
      requests.push({ ...request, messages: [...request.messages] });

      const turn = turns[requests.length - 1] ?? [];

      if (turn instanceof Error) throw turn;

      yield* turn;
    },
  };

  return { client, requests };
}

function tool(
  name: string,
  execute: Tool["execute"] = async () => ({ content: `${name} ran` }),
): Tool {
  return { definition: { function: { name }, type: "function" }, execute };
}

async function collect(
  client: InferenceClient,
  tools: Tool[] = [],
  options?: RunOptions,
  signal?: AbortSignal,
): Promise<HarnessEvent[]> {
  const events: HarnessEvent[] = [];

  for await (const event of createHarness(client).run(USER, tools, signal, options))
    events.push(event);

  return events;
}

function types(events: HarnessEvent[]): string[] {
  return events.map((event) => event.type);
}

function last(events: HarnessEvent[]): HarnessEvent {
  return events[events.length - 1];
}

function results(events: HarnessEvent[]) {
  return events.filter((event) => event.type === "tool_result");
}

describe("createHarness", () => {
  it("ends after a turn without tool calls", async () => {
    const { client, requests } = scriptedClient([
      [
        { delta: "think", type: "reasoning" },
        { delta: "Hel", type: "text" },
        { delta: "lo", type: "text" },
      ],
    ]);
    const events = await collect(client);

    expect(types(events)).toEqual(["turn_start", "reasoning", "text", "text", "message", "done"]);
    expect(events[4]).toMatchObject({ content: "Hello", final: true, reasoning: "think" });
    expect(last(events)).toMatchObject({ reason: "complete" });
    expect(requests[0].tools).toBeUndefined();
  });

  it("runs the called tool and sends its result with the next request", async () => {
    const { client, requests } = scriptedClient([
      [{ delta: "let me look", type: "text" }, callEvent("read")],
      [{ delta: "done", type: "text" }],
    ]);
    const events = await collect(client, [tool("read")]);

    expect(types(events)).toEqual([
      "turn_start",
      "text",
      "tool_call_delta",
      "message",
      "tool_call",
      "tool_result",
      "turn_end",
      "turn_start",
      "text",
      "message",
      "turn_end",
      "done",
    ]);
    expect(events[3]).toMatchObject({
      final: false,
      toolCalls: [{ id: "call_0", type: "function" }],
    });
    expect(requests[1].messages.slice(1)).toEqual([
      {
        content: "let me look",
        reasoning_content: undefined,
        role: "assistant",
        tool_calls: [
          { function: { arguments: "{}", name: "read" }, id: "call_0", type: "function" },
        ],
      },
      { content: "read ran", role: "tool", tool_call_id: "call_0" },
    ]);
    expect(requests[0].tools).toEqual([{ function: { name: "read" }, type: "function" }]);
  });

  it("sends a result's media parts after its text", async () => {
    const image = { image_url: { url: "data:image/png;base64,AAAA" }, type: "image_url" } as const;
    const { client, requests } = scriptedClient([[callEvent("shot")], []]);

    await collect(client, [tool("shot", async () => ({ content: "saved", parts: [image] }))]);

    expect(requests[1].messages[2]).toEqual({
      content: [{ text: "saved", type: "text" }, image],
      role: "tool",
      tool_call_id: "call_0",
    });
  });

  it("reports an unknown tool and a tool that throws to the model", async () => {
    const { client } = scriptedClient([[callEvent("missing", "broken")], []]);
    const events = await collect(client, [
      tool("broken", async () => {
        throw new Error("boom");
      }),
    ]);

    expect(results(events).map((event) => event.result)).toEqual([
      { content: "Error: Unknown tool: missing", isError: true },
      { content: "Error: boom", isError: true },
    ]);
    expect(last(events)).toMatchObject({
      timings: {
        agentic: { toolCalls: [{ success: false }, { success: false }], toolCallsCount: 2 },
      },
    });
  });

  it("times each call by its id with its wall-clock start and end", async () => {
    const { client } = scriptedClient([[callEvent("first", "second")], []]);
    const before = Date.now();
    const events = await collect(client, [tool("first"), tool("second")]);
    const toolCalls = (last(events) as { timings: { agentic: { toolCalls: unknown[] } } }).timings
      .agentic.toolCalls as Array<{ id: string; startedAt: number; endedAt: number }>;

    expect(toolCalls.map((timing) => timing.id)).toEqual(["call_0", "call_1"]);

    for (const timing of toolCalls) {
      expect(timing.startedAt).toBeGreaterThanOrEqual(before);
      expect(timing.endedAt).toBeGreaterThanOrEqual(timing.startedAt);
    }

    expect(toolCalls[1].startedAt).toBeGreaterThanOrEqual(toolCalls[0].endedAt);
  });

  it("emits a streaming tool's updates before its result", async () => {
    const { client } = scriptedClient([[callEvent("shell")], []]);
    const events = await collect(client, [
      tool("shell", async (_call, { update }) => {
        update("");
        await Promise.resolve();
        update("a");
        update("ab");

        return { content: "ab" };
      }),
    ]);
    const updates = events.filter((event) => event.type === "tool_update");

    // "a" was replaced before the consumer asked for it
    expect(updates.map((event) => event.content)).toEqual(["", "ab"]);
    expect(types(events).indexOf("tool_result")).toBeGreaterThan(
      types(events).lastIndexOf("tool_update"),
    );
  });

  it("uses the duration a tool reports", async () => {
    const { client } = scriptedClient([[callEvent("slow")], []]);
    const events = await collect(client, [
      tool("slow", async () => ({ content: "", durationMs: 1234 })),
    ]);

    expect(last(events)).toMatchObject({ timings: { agentic: { toolsMs: 1234 } } });
  });

  it("ends without a result when a tool rejects with an AbortError", async () => {
    const { client, requests } = scriptedClient([[callEvent("gated")], []]);
    const events = await collect(client, [
      tool("gated", async () => {
        throw new DOMException("Operation was aborted", "AbortError");
      }),
    ]);

    // the call still gets a closing result, so no tool call is left without one
    expect(results(events)).toMatchObject([{ result: { isError: true }, skipped: true }]);
    expect(last(events)).toMatchObject({ reason: "aborted" });
    expect(requests).toHaveLength(1);
  });

  it("stops waiting for a tool that ignores the signal, and closes every call", async () => {
    const controller = new AbortController();
    const { client, requests } = scriptedClient([[callEvent("hang", "after")], []]);
    const events = await collect(
      client,
      [
        tool("hang", () => {
          setTimeout(() => controller.abort(), 5);

          return new Promise<ToolResult>(() => {}); // never settles, never reads the signal
        }),
        tool("after"),
      ],
      undefined,
      controller.signal,
    );

    expect(last(events)).toMatchObject({ reason: "aborted" });
    expect(results(events).map((event) => event.toolCall.id)).toEqual(["call_0", "call_1"]);
    expect(results(events).every((event) => event.result.isError)).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it("answers a tool that does not answer in time with an error and goes on", async () => {
    const { client, requests } = scriptedClient([[callEvent("hang", "after")], []]);
    const events = await collect(
      client,
      [tool("hang", () => new Promise<ToolResult>(() => {})), tool("after")],
      { toolTimeoutMs: () => 20 },
    );
    const [first, second] = results(events);

    expect(first).toMatchObject({ result: { isError: true }, skipped: false });
    expect(first.type === "tool_result" && first.result.content).toContain("did not answer");
    expect(second).toMatchObject({ result: { content: "after ran" } });
    expect(requests).toHaveLength(2);
    expect(last(events)).toMatchObject({ reason: "complete" });
  });

  it("does not count the time a tool has paused its clock", async () => {
    const { client } = scriptedClient([[callEvent("gated")], []]);
    const events = await collect(
      client,
      [
        tool("gated", async (_call, context) => {
          const resume = context.pauseTimeout();

          await new Promise((resolve) => setTimeout(resolve, 60)); // longer than the limit: the person is deciding
          resume();

          return { content: "approved and ran" };
        }),
      ],
      { toolTimeoutMs: () => 30 },
    );

    expect(results(events)).toMatchObject([{ result: { content: "approved and ran" } }]);
  });

  it("keeps what a streaming tool had shown when the run is stopped", async () => {
    const controller = new AbortController();
    const { client } = scriptedClient([[callEvent("shell")], []]);
    const events = await collect(
      client,
      [
        tool("shell", (_call, context) => {
          context.update("partial output");
          setTimeout(() => controller.abort(), 5);

          return new Promise<ToolResult>(() => {});
        }),
      ],
      undefined,
      controller.signal,
    );
    const [closing] = results(events);

    expect(closing.type === "tool_result" && closing.result.content).toMatch(
      /^partial output\n\n.*stopped/,
    );
  });

  it("keeps what a streaming tool had shown when it times out, and says it may still finish", async () => {
    const { client } = scriptedClient([[callEvent("shell")], []]);
    const events = await collect(
      client,
      [
        tool("shell", (_call, context) => {
          context.update("partial output");

          return new Promise<ToolResult>(() => {});
        }),
      ],
      { toolTimeoutMs: () => 20 },
    );
    const [first] = results(events);
    const text = first.type === "tool_result" ? first.result.content : "";

    expect(text).toMatch(/^partial output\n\n/);
    expect(text).toContain("may still finish");
    expect(text).toContain("20 ms");
  });

  it("tells a timed-out tool to stop through its own signal", async () => {
    let toolSignal: AbortSignal | undefined;
    const { client } = scriptedClient([[callEvent("hang")], []]);

    await collect(
      client,
      [
        tool("hang", (_call, context) => {
          toolSignal = context.signal;

          return new Promise<ToolResult>(() => {});
        }),
      ],
      { toolTimeoutMs: () => 20 },
      new AbortController().signal,
    );
    expect(toolSignal?.aborted).toBe(true);
  });

  it("keeps the real result of a call that finished when the run is stopped right after it", async () => {
    const controller = new AbortController();
    const { client } = scriptedClient([[callEvent("write", "next")], []]);
    const events = await collect(
      client,
      [
        tool("write", async () => {
          controller.abort();

          return { content: "wrote file OK" };
        }),
        tool("next"),
      ],
      undefined,
      controller.signal,
    );
    const [first, second] = results(events);

    expect(first).toMatchObject({ result: { content: "wrote file OK" }, skipped: false });
    expect(second).toMatchObject({ result: { isError: true }, skipped: true });
    expect(last(events)).toMatchObject({ reason: "aborted" });
  });

  it("leaves no timer behind when the run is stopped while a call waits for approval", async () => {
    vi.useFakeTimers();

    try {
      const controller = new AbortController();
      const { client } = scriptedClient([[callEvent("gated")], []]);
      const run = collect(
        client,
        [
          tool("gated", async (_call, context) => {
            const resume = context.pauseTimeout();

            try {
              await new Promise((resolve) => setTimeout(resolve, 50)); // the card, answered by the abort
            } finally {
              resume();
            }

            throw new DOMException("Operation was aborted", "AbortError");
          }),
        ],
        { toolTimeoutMs: () => 120_000 },
        controller.signal,
      );

      await vi.advanceTimersByTimeAsync(10);
      controller.abort();
      await vi.advanceTimersByTimeAsync(100);
      await run;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("works where AbortSignal.any does not exist", async () => {
    const original = AbortSignal.any;

    // @ts-expect-error older browsers (Safari before 17.4) have no AbortSignal.any
    delete AbortSignal.any;

    try {
      const controller = new AbortController();
      const added: string[] = [];
      const removed: string[] = [];
      const add = controller.signal.addEventListener.bind(controller.signal);
      const remove = controller.signal.removeEventListener.bind(controller.signal);

      controller.signal.addEventListener = ((type: string, ...rest: [never]) => {
        added.push(type);
        add(type, ...rest);
      }) as typeof add;
      controller.signal.removeEventListener = ((type: string, ...rest: [never]) => {
        removed.push(type);
        remove(type, ...rest);
      }) as typeof remove;

      // 1. the tool runs, and the run's abort reaches it
      const seen: AbortSignal[] = [];
      const first = scriptedClient([[callEvent("read")], []]);
      const ran = await collect(
        first.client,
        [
          tool("read", async (_call, context) => {
            seen.push(context.signal as AbortSignal);

            return { content: "ok" };
          }),
        ],
        undefined,
        controller.signal,
      );

      expect(results(ran)).toMatchObject([{ result: { content: "ok" } }]);
      expect(added.length).toBe(removed.length); // no listener is left on the run signal

      const second = scriptedClient([[callEvent("hang")], []]);
      const stopped = collect(
        second.client,
        [
          tool("hang", (_call, context) => {
            seen.push(context.signal as AbortSignal);
            setTimeout(() => controller.abort(), 5);

            return new Promise<ToolResult>(() => {});
          }),
        ],
        undefined,
        controller.signal,
      );

      expect(last(await stopped)).toMatchObject({ reason: "aborted" });
      expect(seen[1].aborted).toBe(true);

      // 2. a timeout aborts only the call's own signal
      const runSignal = new AbortController();
      const third = scriptedClient([[callEvent("hang")], []]);

      await collect(
        third.client,
        [
          tool("hang", (_call, context) => {
            seen.push(context.signal as AbortSignal);

            return new Promise<ToolResult>(() => {});
          }),
        ],
        { toolTimeoutMs: () => 20 },
        runSignal.signal,
      );
      expect(seen[2].aborted).toBe(true);
      expect(runSignal.signal.aborted).toBe(false);

      // 3. a run signal that is already aborted ends the run without running the tool
      const already = AbortSignal.abort();
      const fourth = scriptedClient([[callEvent("read")], []]);
      const calls: string[] = [];
      const ended = await collect(
        fourth.client,
        [tool("read", async () => (calls.push("read"), { content: "x" }))],
        undefined,
        already,
      );

      expect(calls).toEqual([]);
      expect(last(ended)).toMatchObject({ reason: "aborted" });
    } finally {
      AbortSignal.any = original;
    }
  });

  it("keeps the result of a tool that finishes many awaits after the abort", async () => {
    const controller = new AbortController();
    const { client } = scriptedClient([[callEvent("slowish")], []]);
    const events = await collect(
      client,
      [
        tool("slowish", async () => {
          controller.abort();

          for (let i = 0; i < 25; i++) await Promise.resolve();

          return { content: "finished anyway" };
        }),
      ],
      undefined,
      controller.signal,
    );

    expect(results(events)).toMatchObject([{ result: { content: "finished anyway" }, skipped: false }]);
  });

  it("gives a tool the limit its name is given", async () => {
    const limits: string[] = [];
    const { client } = scriptedClient([[callEvent("read")], []]);

    await collect(client, [tool("read")], {
      toolTimeoutMs: (call) => {
        limits.push(call.function.name);

        return 1000;
      },
    });
    expect(limits).toEqual(["read"]);
  });

  it("keeps the partial output when the signal aborts mid-stream", async () => {
    const controller = new AbortController();
    const client: InferenceClient = {
      async *stream() {
        yield { delta: "par", type: "text" };
        controller.abort();
        throw new DOMException("Operation was aborted", "AbortError");
      },
    };
    const events = await collect(client, [], undefined, controller.signal);

    expect(types(events)).toEqual(["turn_start", "text", "message", "done"]);
    expect(events[2]).toMatchObject({ content: "par", final: true });
    expect(last(events)).toMatchObject({ reason: "aborted" });
  });

  it("ends with an error event when the stream fails", async () => {
    const { client } = scriptedClient([new Error("HTTP 500")]);
    const events = await collect(client);

    expect(types(events)).toEqual(["turn_start", "message", "error"]);
    expect(last(events)).toMatchObject({ error: { message: "HTTP 500" } });
  });

  it("keeps the tool calls of the turn it is interrupted after, and runs none", async () => {
    const { client, requests } = scriptedClient([[callEvent("read")], []]);
    const events = await collect(client, [tool("read")], { interrupted: () => true });

    expect(types(events)).toEqual(["turn_start", "tool_call_delta", "message", "done"]);
    expect(events[2]).toMatchObject({ final: true, toolCalls: [{ id: "call_0" }] });
    expect(last(events)).toMatchObject({ reason: "interrupted" });
    expect(requests).toHaveLength(1);
  });

  it("skips the tool calls left when it is interrupted between two", async () => {
    let interrupted = false;

    const { client, requests } = scriptedClient([[callEvent("first", "second", "third")], []]);
    const events = await collect(
      client,
      [
        tool("first", async (): Promise<ToolResult> => {
          interrupted = true;

          return { content: "first ran" };
        }),
        tool("second"),
        tool("third"),
      ],
      { interrupted: () => interrupted },
    );

    expect(results(events).map((event) => [event.result.content, event.skipped])).toEqual([
      ["first ran", false],
      [INTERRUPTED_TOOL_RESULT, true],
      [INTERRUPTED_TOOL_RESULT, true],
    ]);
    expect(last(events)).toMatchObject({ reason: "interrupted" });
    expect(requests).toHaveLength(1);
  });

  it("asks at the turn limit and starts the turn count again when it goes on", async () => {
    const answers = [true, false];
    const { client } = scriptedClient([[callEvent("read")], [callEvent("read")], []]);
    const events = await collect(client, [tool("read")], {
      maxTurns: 1,
      onTurnLimit: async () => answers.shift() ?? false,
    });
    const turns = events.filter((event) => event.type === "turn_start");

    expect(turns.map((event) => event.turn)).toEqual([1, 1]);
    expect(last(events)).toMatchObject({ reason: "turn_limit" });
  });

  it("adds up the timings of every turn", async () => {
    const timings = (n: number): InferenceEvent => ({
      timings: { cache_n: 1, predicted_ms: n, predicted_n: n, prompt_ms: n, prompt_n: n },
      type: "timings",
    });
    const { client } = scriptedClient([[timings(10), callEvent("read")], [timings(5)]]);
    const events = await collect(client, [tool("read")]);
    const live = events
      .filter((event) => event.type === "timings")
      .map((event) => event.llm?.predicted_n);

    expect(live).toEqual([10, 15]);
    expect(last(events)).toMatchObject({
      timings: {
        agentic: {
          llm: { predicted_ms: 15, predicted_n: 15, prompt_ms: 15, prompt_n: 15 },
          perTurn: [{ turn: 1 }, { turn: 2 }],
          toolCallsCount: 1,
          turns: 2,
        },
        cache_n: 1,
        predicted_n: 5,
      },
    });
  });

  it("reports the last request's timings alone when no tool ran", async () => {
    const { client } = scriptedClient([[{ timings: { predicted_n: 3 }, type: "timings" }]]);
    const events = await collect(client);

    expect(types(events)).toEqual(["turn_start", "timings", "message", "turn_end", "done"]);
    expect(last(events)).toEqual({ reason: "complete", timings: { predicted_n: 3 }, type: "done" });
  });
});

// C-468 G: a reply the window cut gets one more call (the caller compacts and says what to tell the model)
describe("onCutReply", () => {
  const cut = (text: string): InferenceEvent[] => [{ delta: text, type: "text" }, { reason: "length", type: "finish" }];
  const stop = (text: string): InferenceEvent[] => [{ delta: text, type: "text" }, { reason: "stop", type: "finish" }];

  it("keeps the cut reply as written, adds the note, calls once more and ends with the continuation", async () => {
    const { client, requests } = scriptedClient([cut("The answer starts and"), stop(" ends here.")]);
    const asked: unknown[] = [];
    const events = await collect(client, [], { onCutReply: (info) => (asked.push(info), "NOTE") });

    expect(requests).toHaveLength(2);
    expect(asked).toHaveLength(1);
    expect(requests[1].messages.slice(1)).toEqual([
      { content: "The answer starts and", reasoning_content: undefined, role: "assistant" },
      { content: "NOTE", role: "user" },
    ]);

    const messages = events.filter((e) => e.type === "message");

    expect(messages.map((m) => [m.content, m.final])).toEqual([["The answer starts and", false], [" ends here.", true]]);
    expect(events.filter((e) => e.type === "cut_continued")).toEqual([{ note: "NOTE", type: "cut_continued" }]);
    expect(last(events)).toMatchObject({ reason: "complete", type: "done" });
  });

  it("never continues twice: a second cut ends the run with that reply", async () => {
    const { client, requests } = scriptedClient([cut("one"), cut("two"), stop("never reached")]);
    const events = await collect(client, [], { onCutReply: () => "NOTE" });

    expect(requests).toHaveLength(2);
    expect(events.filter((e) => e.type === "cut_continued")).toHaveLength(1);
    expect(events.filter((e) => e.type === "message").map((m) => [m.content, m.final])).toEqual([["one", false], ["two", true]]);
    expect(last(events)).toMatchObject({ reason: "complete", type: "done" });
  });

  it("ends as it does today when the hook declines (null), when none is given, and for a normal stop", async () => {
    for (const options of [{ onCutReply: () => null }, {}]) {
      const { client, requests } = scriptedClient([cut("cut"), stop("unused")]);
      const events = await collect(client, [], options);

      expect(requests).toHaveLength(1);
      expect(types(events)).not.toContain("cut_continued");
      expect(last(events)).toMatchObject({ reason: "complete", type: "done" });
    }

    let asked = 0;
    const { client } = scriptedClient([stop("fine")]);

    await collect(client, [], { onCutReply: () => (asked++, "NOTE") });
    expect(asked).toBe(0);
  });

  it("is not asked for a cut tool call", async () => {
    let asked = 0;
    const { client, requests } = scriptedClient([[callEvent("t"), { reason: "length", type: "finish" }], stop("done")]);

    await collect(client, [tool("t")], { onCutReply: () => (asked++, "NOTE") });
    expect(asked).toBe(0);
    expect(requests).toHaveLength(2);
  });
});
