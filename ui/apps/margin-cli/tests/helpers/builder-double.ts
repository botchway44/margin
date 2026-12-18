// A minimal RequestBuilder, used ONLY in tests. It is not the app's request logic (that is the core's buildRequest, wired in phase 2): it puts the
// notes, the date and the stored messages in a request, so the loop has something to run on.
import { MessageRole, MessageType, sliceAtLastCompaction, type CoreMessage } from "@margin/agent-core";
import type { Message } from "@ggml-org/llama-harness";
import type { ChatContext, ChatRequestBody, FinalizeInput, NormalizeInput, RequestBuilder } from "../../src/request-builder.js";

function system(context: ChatContext): Message {
  const parts = ["DOUBLE SYSTEM PROMPT", context.notes.text, context.today ? `Today is ${context.today}.` : ""].filter(Boolean);

  return { content: parts.join("\n\n"), role: "system" };
}

function convert(m: CoreMessage): Message | null {
  if (m.role === MessageRole.USER) return { content: m.type === MessageType.COMPACTION ? `SUMMARY: ${m.content}` : m.content, role: "user" };

  if (m.role === MessageRole.ASSISTANT) return { content: m.content, role: "assistant" };

  return null;
}

export function builderDouble(): RequestBuilder {
  return {
    finalize(input: FinalizeInput): ChatRequestBody {
      return { messages: input.messages, model: input.model, stream: true, tools: input.tools.length ? input.tools : undefined };
    },
    normalize(input: NormalizeInput): Message[] {
      const view = sliceAtLastCompaction(input.branch).flatMap((m) => convert(m) ?? []);

      return [system(input), ...view];
    },
  };
}
