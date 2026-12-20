// The model client the harness loop runs on: the harness's own OpenAI client (it parses the stream), with the request body replaced by the one the
// RequestBuilder makes, so the body is the app's and not the harness's default.
import {
  calibrateFromReply,
  toolDefinitionTokens,
  MAX_OVERFLOW_RETRIES,
  MessageRole,
  readOverflow,
  retryTarget,
  shrinkAfterOverflow,
  type ApiChatMessageData,
  type MidRunCompactor,
  type Overflow,
} from "@margin/agent-core";
import { toApiMessages, toHarnessMessages } from "./convert.js";
import { createOpenAIClient, type InferenceClient, type InferenceEvent, type InferenceRequest } from "@ggml-org/llama-harness";
import { rewriteUnknownToolResults } from "./tools/refusal.js";
import type { ChatContext, ChatRequestBody, RequestBuilder } from "./request-builder.js";

/** The server's refusal of a tool call whose arguments are not valid JSON, and what the model is told before it tries again. */
const MALFORMED_CALL = /Failed to parse tool call arguments/;
const MALFORMED_NOTE = "Your last tool call was malformed (its arguments were not valid JSON), so it did not run. Write it again as a shorter call: for a long file, use several small commands instead of one long one.";

export interface RequestRecorder {
  record(body: ChatRequestBody): void;
}

export interface CliInferenceOptions {
  modelUrl: string;
  model?: string;
  builder: RequestBuilder;
  context: ChatContext;
  recorder: RequestRecorder;
  /** before each model call a run that has filled the window gets its older part summarized, in that request only (midrun.ts) */
  midRun?: MidRunCompactor;
  /** told when the first piece of each reply arrives (the live store's status: "waiting for the model" ends) */
  onFirstToken?: () => void;
  /** only tests replace it */
  fetchImpl?: typeof fetch;
}

export function createCliInference(options: CliInferenceOptions): InferenceClient {
  const send = options.fetchImpl ?? fetch;

  return {
    async *stream(request: InferenceRequest): AsyncGenerator<InferenceEvent> {
      const history = rewriteUnknownToolResults(request.messages);
      // what the tool definitions really weigh: the gauge, the tool's answer and the trigger all use this one number
      const toolTokens = toolDefinitionTokens(request.tools ?? []);
      const first: ApiChatMessageData[] = options.midRun ? await options.midRun.prepare(options.context.conversationId, toApiMessages(history), undefined, toolTokens) : toApiMessages(history);
      let sentApi = first;

      for (let attempt = 0; ; attempt += 1) {
        const messages = options.midRun || attempt > 0 ? toHarnessMessages(sentApi) : history;
        const body = options.builder.finalize({
          ...options.context,
          messages,
          model: options.model,
          tools: request.tools ?? [],
          ...(options.midRun ? { autoFraction: options.midRun.autoFraction() } : {}),
          conversationId: options.context.conversationId,
        });

        options.recorder.record(body);

        const inner = createOpenAIClient({
          baseUrl: options.modelUrl,
          fetch: (input, init) => {
            const headers = new Headers(init?.headers);

            headers.set("x-conversation-id", options.context.conversationId);

            return send(input, { ...init, body: JSON.stringify(body), headers });
          },
        });
        let started = false;

        try {
          for await (const event of inner.stream(request)) {
            if (!started) options.onFirstToken?.();

            started = true;

            // every reply teaches the token scale what the server really counted (C-468), so the next check of this run is not blind
            if ("timings" in event && event.timings) calibrateFromReply(event.timings, sentApi, toolTokens, options.context.conversationId);

            yield event;
          }

          return;
        } catch (error) {
          // the model wrote a tool call the server could not parse (long text with quotes in its arguments): say so, and let it write the call again (C-471)
          if (!started && attempt < MAX_OVERFLOW_RETRIES && MALFORMED_CALL.test(error instanceof Error ? error.message : "")) {
            sentApi = [...sentApi, { content: MALFORMED_NOTE, role: MessageRole.USER }];

            continue;
          }

          const overflow = started || attempt >= MAX_OVERFLOW_RETRIES ? null : readOverflow(error);
          const smaller = overflow ? await shrinkRequest(options, toApiMessages(history), sentApi, overflow, attempt + 1, toolTokens) : null;

          if (!smaller) throw error;

          sentApi = smaller;
        }
      }
    },
  };
}

/**
 * The server refused the request as too big: learn the real size, summarize the older part of the run (even with automatic compaction off), then trim
 * what is still too big. Null when nothing could be cut.
 */
async function shrinkRequest(options: CliInferenceOptions, whole: ApiChatMessageData[], sent: ApiChatMessageData[], overflow: Overflow, attempt: number, toolTokens: number): Promise<ApiChatMessageData[] | null> {
  const learned = shrinkAfterOverflow(sent, overflow, toolTokens, attempt);
  // the target is for the whole request, tools in it: the compactor counts them in the size, so nothing is taken off twice
  const target = retryTarget(overflow.contextTokens, attempt);
  const summarized = options.midRun ? await options.midRun.prepare(options.context.conversationId, whole, target, toolTokens) : (learned ?? sent);

  return shrinkAfterOverflow(summarized, overflow, toolTokens, attempt) ?? (summarized !== sent ? summarized : null);
}
