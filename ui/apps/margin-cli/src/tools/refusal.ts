// What margin-cli refuses, and the words it says. The plan's exact sentence (the agent-core-cli plan (not in this repo) section 4, "Refusal").
import { BuiltInTool, needFor, refusalText } from "@margin/agent-core";
import type { Message } from "@ggml-org/llama-harness";

export { needFor, refusalText } from "@margin/agent-core";
export type { Need } from "@margin/agent-core";

/** The tools v1 offers the model: the file tools through llama-server, then the app's own notebook and chat-search tools. */
export const V1_SERVER_TOOLS: readonly string[] = [BuiltInTool.SERVER_FILE_GLOB_SEARCH, BuiltInTool.SERVER_GREP_SEARCH, BuiltInTool.SERVER_READ_FILE];

/** The file tools that change files: an opt-in group (`--tools files-write`), confined to the chat's work folder. */
export const WRITE_SERVER_TOOLS: readonly string[] = [BuiltInTool.SERVER_WRITE_FILE, BuiltInTool.SERVER_EDIT_FILE];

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

/**
 * What `--tools` asks for: the tool groups, comma separated. `v1` is always on; `files-write` adds write_file and edit_file. Anything else is refused.
 * `shell` adds exec_shell_command, run through the store's headless fence (tools/shell.ts), and implies `files-write` (the app offers the shell only when a
 * write tool is served). `--tools shell` and `--tools v1,files-write,shell` mean the same. The caller still needs --folder or --no-cwd for it (cli.ts).
 */
export function toolGroups(value: string): { write: boolean; shell: boolean } | { refusal: string } {
  const groups = value.split(",").map((g) => g.trim()).filter(Boolean);
  const unknown = groups.find((g) => g !== "v1" && g !== "files-write" && g !== "shell");
  const shell = groups.includes("shell");

  return unknown === undefined ? { shell, write: shell || groups.includes("files-write") } : { refusal: flagRefusal(unknown) };
}
