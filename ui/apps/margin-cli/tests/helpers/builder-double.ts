// A minimal RequestBuilder for unit tests of the command line. It is NOT the app's request logic (real-builder.ts calls that, and the parity test
// holds it to the app): it puts the notes and the stored messages in a request so the loop has something to run on.
import { MessageRole, MessageType, type CoreMessage } from "@margin/agent-core";
import type { Message } from "@ggml-org/llama-harness";
import { toApiMessages } from "../../src/convert.js";
import type { ChatRequestBody, FinalizeInput, NormalizeInput, RequestBuilder } from "../../src/request-builder.js";

function convert(m: CoreMessage): Message[] {
  if (m.role === MessageRole.USER) return [{ content: m.type === MessageType.COMPACTION ? `SUMMARY: ${m.content}` : m.content, role: "user" }];

  return m.role === MessageRole.ASSISTANT ? [{ content: m.content, role: "assistant" }] : [];
}

export function builderDouble(): RequestBuilder {
  return {
    finalize(input: FinalizeInput): ChatRequestBody {
      return { messages: toApiMessages(input.messages), model: input.model, stream: true, tools: input.tools.length ? input.tools : undefined };
    },
    normalize(input: NormalizeInput): Message[] {
      return [{ content: ["DOUBLE SYSTEM PROMPT", input.notes.text].filter(Boolean).join("\n\n"), role: "system" }, ...input.branch.flatMap(convert)];
    },
  };
}
