// The model client the harness loop runs on: the harness's own OpenAI client (it parses the stream), with the request body replaced by the one the
// RequestBuilder makes, so the body is the app's and not the harness's default.
import { calibrateFromReply, type ApiChatMessageData, type MidRunCompactor } from "@margin/agent-core";
import { toApiMessages, toHarnessMessages } from "./convert.js";
import { createOpenAIClient, type InferenceClient, type InferenceEvent, type InferenceRequest } from "@ggml-org/llama-harness";
import { rewriteUnknownToolResults } from "./tools/refusal.js";
import type { ChatContext, ChatRequestBody, RequestBuilder } from "./request-builder.js";

/** What a request carries besides its messages: the tool definitions (the same constant the page uses). */
const TOOL_DEFINITION_TOKENS = 1500;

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
  /** only tests replace it */
  fetchImpl?: typeof fetch;
}

export function createCliInference(options: CliInferenceOptions): InferenceClient {
  const send = options.fetchImpl ?? fetch;

  return {
    async *stream(request: InferenceRequest): AsyncGenerator<InferenceEvent> {
      const history = rewriteUnknownToolResults(request.messages);
      const sentApi: ApiChatMessageData[] = options.midRun ? await options.midRun.prepare(options.context.conversationId, toApiMessages(history)) : toApiMessages(history);
      const messages = options.midRun ? toHarnessMessages(sentApi) : history;
      const body = options.builder.finalize({
        ...options.context,
        messages,
        model: options.model,
        tools: request.tools ?? [],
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

      for await (const event of inner.stream(request)) {
        // every reply teaches the token scale what the server really counted (C-468), so the next check of this run is not blind
        if ("timings" in event && event.timings) calibrateFromReply(event.timings, sentApi, TOOL_DEFINITION_TOKENS);

        yield event;
      }
    },
  };
}
