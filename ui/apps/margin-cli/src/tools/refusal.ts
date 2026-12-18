// What margin-cli refuses, and the words it says. The plan's exact sentence (docs/plans/agent-core-cli.md section 4, "Refusal").
import { BuiltInTool } from "@margin/agent-core";
import type { Message } from "@ggml-org/llama-harness";

export type Need = "approvals" | "the browser" | "the board" | "a connector" | "computer control";

/** The tools v1 offers the model: the file tools through llama-server, then the app's own notebook and chat-search tools. */
export const V1_SERVER_TOOLS: readonly string[] = [BuiltInTool.SERVER_FILE_GLOB_SEARCH, BuiltInTool.SERVER_GREP_SEARCH, BuiltInTool.SERVER_READ_FILE];

/** The file tools that change files: an opt-in group (`--tools files-write`), confined to the chat's work folder. */
export const WRITE_SERVER_TOOLS: readonly string[] = [BuiltInTool.SERVER_WRITE_FILE, BuiltInTool.SERVER_EDIT_FILE];

export function refusalText(tool: string, need: Need | string): string {
  return `Not available in margin-cli: ${tool} needs ${need}, which this headless run does not have. Answer from what you can read, or say you cannot.`;
}

const APPROVAL_TOOLS: readonly string[] = [BuiltInTool.SERVER_WRITE_FILE, BuiltInTool.SERVER_EDIT_FILE, BuiltInTool.SERVER_EXEC_SHELL_COMMAND, BuiltInTool.SERVER_BACKGROUND_TASK];
const BROWSER_TOOLS: readonly string[] = [BuiltInTool.BROWSER_RUN_JAVASCRIPT, BuiltInTool.BROWSER_READ_MEDIA, BuiltInTool.SERVER_GET_INFO];

/** What a tool that is not in v1 would need from the person. */
export function needFor(tool: string): Need {
  if (APPROVAL_TOOLS.includes(tool)) return "approvals";

  if (BROWSER_TOOLS.includes(tool) || /^(browser|web|page)_/.test(tool)) return "the browser";

  if (tool.startsWith("board_") || tool.startsWith("task_")) return "the board";

  if (tool.startsWith("sandbox_") || tool.startsWith("schedule_")) return "approvals";

  if (tool.startsWith("computer_") || tool.startsWith("screen_")) return "computer control";

  return "a connector";
}

/** The harness answers a call to a tool it was not given with exactly this text (ui/lib/harness/src/harness.ts). */
const UNKNOWN_PREFIX = "Error: Unknown tool: ";

export function unknownToolName(content: string): string | null {
  return content.startsWith(UNKNOWN_PREFIX) ? content.slice(UNKNOWN_PREFIX.length) : null;
}

/** What `--tools VALUE` says when it asks for more than v1 has. */
export function flagRefusal(value: string): string {
  return refusalText(`--tools ${value}`, "approvals, the browser, the board, a connector or computer control");
}


/**
 * The harness answers a call to a tool it was not given with its own words. The model must read ours instead, and a refusal is a refusal, not
 * an "unknown tool": every such tool message becomes the refusal sentence for the name the call used.
 */
export function rewriteUnknownToolResults(messages: Message[]): Message[] {
  const names = new Map<string, string>();

  return messages.map((m) => {
    if (m.role === "assistant") {
      for (const call of m.tool_calls ?? []) names.set(call.id, call.function.name);

      return m;
    }

    if (m.role !== "tool" || typeof m.content !== "string") return m;

    const unknown = unknownToolName(m.content);

    if (unknown === null) return m;

    const tool = names.get(m.tool_call_id) ?? unknown;

    return { ...m, content: refusalText(tool, needFor(tool)) };
  });
}

/** What `--tools` asks for: the tool groups, comma separated. `v1` is always on; `files-write` adds write_file and edit_file. Anything else is refused. */
export function toolGroups(value: string): { write: boolean } | { refusal: string } {
  const groups = value.split(",").map((g) => g.trim()).filter(Boolean);
  const unknown = groups.find((g) => g !== "v1" && g !== "files-write");

  return unknown === undefined ? { write: groups.includes("files-write") } : { refusal: flagRefusal(unknown) };
}
