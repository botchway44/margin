import { isAbortError } from "./abort.js";
import type {
  DoneReason,
  Harness,
  HarnessEvent,
  InferenceClient,
  LlmTimings,
  LlmTotals,
  Message,
  PartialToolCall,
  RunOptions,
  RunTimings,
  Timings,
  Tool,
  ToolCall,
  ToolCallTiming,
  ToolResult,
  TurnStats,
} from "./types.js";

/** The result of a tool call that did not run because the run was interrupted. */
export const INTERRUPTED_TOOL_RESULT = "Tool execution was interrupted by a new user message.";

/** The result of a tool call that was cut short because the run was stopped. */
export const STOPPED_TOOL_RESULT = "Tool execution was stopped before it finished.";

/** How long a tool call may take when the app does not say. */
export const DEFAULT_TOOL_TIMEOUT_MS = 120_000;

function formatLimit(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${Number((ms / 1000).toFixed(1))} s`;
}

function emptyTotals(): LlmTotals {
  return { predicted_ms: 0, predicted_n: 0, prompt_ms: 0, prompt_n: 0 };
}

function addTimings(totals: LlmTotals, timings: LlmTimings): LlmTotals {
  return {
    predicted_ms: totals.predicted_ms + (timings.predicted_ms ?? 0),
    predicted_n: totals.predicted_n + (timings.predicted_n ?? 0),
    prompt_ms: totals.prompt_ms + (timings.prompt_ms ?? 0),
    prompt_n: totals.prompt_n + (timings.prompt_n ?? 0),
  };
}

function toToolCalls(partial: PartialToolCall[]): ToolCall[] {
  return partial.map((call, index) => ({
    function: {
      arguments: call?.function?.arguments ?? "",
      name: call?.function?.name ?? "",
    },
    id: call?.id ?? `tool_${index}`,
    type: "function",
  }));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The default loop: stream a turn, run the tools the model called, give it the results, and repeat until it answers
 * without a tool call. It keeps no state between runs and stores nothing: the app owns the conversation.
 */
export function createHarness(client: InferenceClient): Harness {
  return {
    run: (messages, tools, signal, options) => run(client, messages, tools, signal, options),
  };
}

async function* run(
  client: InferenceClient,
  messages: Message[],
  tools: Tool[],
  signal?: AbortSignal,
  options: RunOptions = {},
): AsyncGenerator<HarnessEvent> {
  const {
    interrupted = () => false,
    maxTurns = Infinity,
    onCutReply,
    onTurnLimit,
    toolTimeoutMs = () => DEFAULT_TOOL_TIMEOUT_MS,
  } = options;
  const history = [...messages];
  const definitions = tools.map((tool) => tool.definition);
  const toolsByName = new Map(tools.map((tool) => [tool.definition.function.name, tool]));
  const totals: RunTimings = {
    llm: emptyTotals(),
    perTurn: [],
    toolCalls: [],
    toolCallsCount: 0,
    toolsMs: 0,
    turns: 0,
  };

  let lastTimings: LlmTimings | undefined;
  let turn = 0;
  // one automatic continuation of a reply the window cut, per run
  let cutContinued = false;

  const runTimings = (): Timings | undefined => {
    if (totals.toolCallsCount === 0) return lastTimings;

    return {
      agentic: totals,
      cache_n: lastTimings?.cache_n,
      predicted_ms: lastTimings?.predicted_ms,
      predicted_n: lastTimings?.predicted_n,
      prompt_ms: lastTimings?.prompt_ms,
      prompt_n: lastTimings?.prompt_n,
    };
  };
  const done = (reason: DoneReason): HarnessEvent => ({
    reason,
    timings: runTimings(),
    type: "done",
  });

  while (true) {
    if (turn >= maxTurns) {
      const more = onTurnLimit ? await onTurnLimit(signal) : false;

      if (!more || signal?.aborted) {
        yield done(signal?.aborted ? "aborted" : "turn_limit");

        return;
      }

      turn = 0;
    }

    totals.turns = turn + 1;

    if (signal?.aborted) {
      yield done("aborted");

      return;
    }

    yield { turn: turn + 1, type: "turn_start" };

    let content = "";
    let reasoning = "";
    let partialCalls: PartialToolCall[] = [];
    let turnTimings: LlmTimings | undefined;
    let finishReason: string | undefined;

    const stats: TurnStats = { llm: emptyTotals(), toolCalls: [], toolsMs: 0, turn: turn + 1 };
    // the turn's message when the run ends after it: what streamed so far, with the run's timings
    const lastMessage = (toolCalls?: ToolCall[]): HarnessEvent => ({
      content,
      final: true,
      reasoning: reasoning || undefined,
      timings: runTimings(),
      toolCalls,
      type: "message",
    });

    try {
      const stream = client.stream({
        messages: history,
        signal,
        tools: definitions.length > 0 ? definitions : undefined,
      });

      for await (const event of stream) {
        if (event.type === "text") {
          content += event.delta;
          yield event;
        } else if (event.type === "reasoning") {
          reasoning += event.delta;
          yield event;
        } else if (event.type === "finish") {
          finishReason = event.reason;
        } else if (event.type === "tool_calls") {
          partialCalls = event.toolCalls;
          yield { toolCalls: partialCalls, type: "tool_call_delta" };
        } else if (event.type === "timings") {
          if (event.timings) {
            lastTimings = event.timings;
            turnTimings = event.timings;
          }

          yield { ...event, llm: event.timings && addTimings(totals.llm, event.timings) };
        } else {
          yield event;
        }
      }

      if (turnTimings) {
        totals.llm = addTimings(totals.llm, turnTimings);
        stats.llm = addTimings(stats.llm, turnTimings);
      }
    } catch (error) {
      // keep the partial output in both cases
      yield lastMessage();

      if (signal?.aborted) {
        yield done("aborted");
      } else {
        yield {
          error: error instanceof Error ? error : new Error("LLM stream error"),
          timings: runTimings(),
          type: "error",
        };
      }

      return;
    }

    // a client can swallow the abort and end the stream normally: do not take a cut tool call for a complete one
    if (signal?.aborted) {
      yield lastMessage();
      yield done("aborted");

      return;
    }

    if (interrupted()) {
      yield lastMessage(partialCalls.length > 0 ? toToolCalls(partialCalls) : undefined);
      yield done("interrupted");

      return;
    }

    if (partialCalls.length === 0 && finishReason === "length" && onCutReply && !cutContinued) {
      const note = await onCutReply({ timings: turnTimings });

      if (note !== null && !signal?.aborted) {
        cutContinued = true;
        totals.perTurn.push(stats);

        // the cut reply stays in the history, and in the saved chat, exactly as written; the note is only in this run's calls
        yield {
          content,
          final: false,
          reasoning: reasoning || undefined,
          timings: turnTimings,
          type: "message",
        };
        yield { note, type: "cut_continued" };

        history.push({ content, reasoning_content: reasoning || undefined, role: "assistant" });
        history.push({ content: note, role: "user" });

        turn++;

        continue;
      }
    }

    if (partialCalls.length === 0) {
      totals.perTurn.push(stats);

      const timings = runTimings();

      yield lastMessage();

      if (timings) yield { timings, type: "turn_end" };

      yield done("complete");

      return;
    }

    const toolCalls = toToolCalls(partialCalls);

    yield {
      content,
      final: false,
      reasoning: reasoning || undefined,
      timings: turnTimings,
      toolCalls,
      type: "message",
    };

    history.push({
      content: content || undefined,
      reasoning_content: reasoning || undefined,
      role: "assistant",
      tool_calls: toolCalls,
    });

    // the run is over: every call that has no result yet gets one, so the saved chat never holds a call without it
    // `partial` is what the first call had shown while it ran: it stays, with the note after it
    const closeCalls = function* (calls: ToolCall[], partial?: string): Generator<HarnessEvent> {
      for (const [index, call] of calls.entries()) {
        const content =
          index === 0 && partial ? `${partial}\n\n${STOPPED_TOOL_RESULT}` : STOPPED_TOOL_RESULT;

        yield {
          result: { content, isError: true },
          skipped: true,
          toolCall: call,
          type: "tool_result",
        };

        history.push({ content, role: "tool", tool_call_id: call.id });
      }
    };

    for (let i = 0; i < toolCalls.length; i++) {
      const toolCall = toolCalls[i];

      if (signal?.aborted) {
        yield* closeCalls(toolCalls.slice(i));
        yield done("aborted");

        return;
      }

      if (interrupted()) {
        for (const skippedCall of toolCalls.slice(i)) {
          yield {
            result: { content: INTERRUPTED_TOOL_RESULT },
            skipped: true,
            toolCall: skippedCall,
            type: "tool_result",
          };

          history.push({
            content: INTERRUPTED_TOOL_RESULT,
            role: "tool",
            tool_call_id: skippedCall.id,
          });
        }

        break;
      }

      yield { toolCall, type: "tool_call" };

      const tool = toolsByName.get(toolCall.function.name);
      const startTime = performance.now();
      const startedAt = Date.now();

      let result: ToolResult;

      if (!tool) {
        result = { content: `Error: Unknown tool: ${toolCall.function.name}`, isError: true };
      } else {
        // only the latest update matters, so a slow consumer skips the ones in between
        let pendingUpdate: string | undefined;
        let settled = false;
        let stopped: "aborted" | "timeout" | undefined;
        let wake: (() => void) | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let paused = 0;
        let finished = false;
        let lastUpdate: string | undefined;
        // told to stop when the call times out; the run's signal still reaches it too
        const callController = new AbortController();
        const callSignal = callController.signal;

        const limit = toolTimeoutMs(toolCall);
        const notify = () => {
          wake?.();
          wake = undefined;
        };
        const startClock = () => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            stopped = "timeout";
            callController.abort();
            notify();
          }, limit);
        };
        const onAbort = () => {
          stopped = "aborted";
          notify();
        };

        // the run's abort reaches the call through its own controller (AbortSignal.any needs Safari 17.4)
        const forwardAbort = () => callController.abort(signal?.reason);

        startClock();
        signal?.addEventListener("abort", onAbort, { once: true });
        signal?.addEventListener("abort", forwardAbort, { once: true });
        if (signal?.aborted) forwardAbort();

        const execution = Promise.resolve()
          .then(() =>
            tool.execute(toolCall, {
              pauseTimeout: () => {
                paused++;
                clearTimeout(timer);

                let resumed = false;

                return () => {
                  if (resumed) return;

                  resumed = true;
                  paused--;

                  if (paused === 0 && !settled && !stopped && !finished) startClock();
                };
              },
              signal: callSignal,
              update: (updated) => {
                lastUpdate = updated;
                pendingUpdate = updated;
                notify();
              },
            }),
          )
          .finally(() => {
            settled = true;
            notify();
          });

        // the rejection is handled below, after the updates are drained
        execution.catch(() => {});

        try {
          while (true) {
            if (pendingUpdate !== undefined) {
              const updated = pendingUpdate;

              pendingUpdate = undefined;
              yield { content: updated, toolCall, type: "tool_update" };
            } else if (settled || stopped || signal?.aborted) {
              break;
            } else {
              await new Promise<void>((resolve) => (wake = resolve));
            }
          }
        } finally {
          finished = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          signal?.removeEventListener("abort", forwardAbort);
        }

        // a tool that returns in the same breath as the abort has finished: give its result one macrotask to land
        if (!settled && signal?.aborted) {
          let tick: ReturnType<typeof setTimeout> | undefined;

          await Promise.race([
            execution.catch(() => {}),
            new Promise<void>((resolve) => (tick = setTimeout(resolve, 0))),
          ]);
          clearTimeout(tick);
        }

        if (!settled && (stopped === "aborted" || signal?.aborted)) {
          yield* closeCalls(toolCalls.slice(i), lastUpdate);
          yield done("aborted");

          return;
        }

        if (!settled) {
          const note = `Error: the ${toolCall.function.name} tool did not answer in ${formatLimit(limit)}; it was told to stop and may still finish.`;

          result = { content: lastUpdate ? `${lastUpdate}\n\n${note}` : note, isError: true };
        } else {
          try {
            result = await execution;
          } catch (error) {
            if (isAbortError(error)) {
              yield* closeCalls(toolCalls.slice(i), lastUpdate);
              yield done("aborted");

              return;
            }

            result = { content: `Error: ${errorMessage(error)}`, isError: true };
          }
        }
      }

      const durationMs = Math.round(result.durationMs ?? performance.now() - startTime);
      const timing: ToolCallTiming = {
        duration_ms: durationMs,
        endedAt: Date.now(),
        id: toolCall.id,
        name: toolCall.function.name,
        startedAt,
        success: !result.isError,
      };

      totals.toolCalls.push(timing);
      totals.toolCallsCount++;
      totals.toolsMs += durationMs;
      stats.toolCalls.push(timing);
      stats.toolsMs += durationMs;

      // a call that finished keeps its real result, even when the run was stopped right after it
      yield { result, skipped: false, toolCall, type: "tool_result" };

      history.push({
        content: result.parts?.length
          ? [{ text: result.content, type: "text" }, ...result.parts]
          : result.content,
        role: "tool",
        tool_call_id: toolCall.id,
      });

      if (signal?.aborted) {
        yield* closeCalls(toolCalls.slice(i + 1));
        yield done("aborted");

        return;
      }
    }

    if (stats.toolCalls.length > 0) {
      totals.perTurn.push(stats);

      const timings = runTimings();

      if (timings) yield { timings, type: "turn_end" };
    }

    if (interrupted()) {
      yield done("interrupted");

      return;
    }

    turn++;
  }
}
