// H-16 S0a: builds a long tool run for the goal-survival test. The message shape is the one the real run uses
// (see tests/overflow-recovery.test.ts): system, the goal as the first user message, then one assistant message
// with a read_file tool call and one tool result per step. The tool results are 1,000 to 3,000 tokens (about 4
// characters per token), sized by a simple counter so the run is the same on every run.
import { MessageRole } from "../../src/enums.js";
import type { ApiChatMessageData } from "../../src/types.js";

// About 4 characters per token.
const CHARS_PER_TOKEN = 4;

// The goal of the run, word for word (the test checks it survives to the end).
export const GOAL = "Rename the export in every report script. The output file must be called report-7.csv and nothing else.";

// The tool result size of step i (1-based) in tokens: 1,000 to 3,000, varied by a counter, no random.
export function stepTokens(step: number): number {
  return 1000 + ((step * 137) % 2001);
}

// The start of the run: the system message and the goal.
export function newRun(): ApiChatMessageData[] {
  return [
    { content: "You are a coding assistant.", role: MessageRole.SYSTEM },
    { content: GOAL, role: MessageRole.USER },
  ];
}

// Appends the next step (step is 1-based): one assistant read_file call and its tool result.
export function addStep(messages: ApiChatMessageData[], step: number): void {
  const id = `c${step}`;

  messages.push({
    content: "",
    role: MessageRole.ASSISTANT,
    tool_calls: [{ function: { arguments: JSON.stringify({ path: `file-${step}.txt` }), name: "read_file" }, id, type: "function" }],
  });
  messages.push({ content: "x".repeat(stepTokens(step) * CHARS_PER_TOKEN), role: MessageRole.TOOL, tool_call_id: id });
}
