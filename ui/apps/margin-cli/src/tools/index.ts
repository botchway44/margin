// The v1 tool set and the gate every call passes through, in the order of the app's executeTool (stores/agentic/index.svelte.ts):
// private-path block, loop guard, folder guard, memory budget, then the call itself, then the loop guard and budget are told what came back.
import { buildGetDatetimeToolDefinition, buildNotebookToolDefinitions, buildSearchChatsToolDefinition, BuiltInTool, datetimeToolContent, LoopGuard, MemoryBudget, NOTEBOOK_TOOLS, REPEAT_BLOCKED_MESSAGE, type NotebookToolName } from "@margin/agent-core";
import type { Tool, ToolCall, ToolDefinition, ToolResult } from "@ggml-org/llama-harness";
import { asStrings, isRecord, tryParseJson, type JsonObject } from "../json.js";
import type { MemoryNotes, StoreClient } from "../store-client.js";
import { listServerTools, runServerTool, type ToolOutput } from "./files.js";
import { runNotebookTool } from "./notebook.js";
import { blockedLivePaths, blockedPrivatePaths } from "./private-paths.js";
import { V1_SERVER_TOOLS } from "./refusal.js";
import { runSearchChats } from "./search-chats.js";

export interface ToolEnv {
  store: StoreClient;
  modelUrl: string;
  conversationId: string;
  /** the folder the chat was opened on (`--folder`), or null */
  folder: string | null;
  notes: MemoryNotes;
  home: string | null;
  /** the date `get_datetime` answers with: `--date`, else the clock (the app answers with its own clock) */
  clock: () => Date;
  /** the owner's live Margin folders (guard.ts liveFolders): no file tool reaches them */
  live: readonly string[];
  fetchImpl?: typeof fetch;
}

function isNotebookTool(name: string): name is NotebookToolName {
  return NOTEBOOK_TOOLS.some((t) => t === name);
}

function sortedByName(defs: ToolDefinition[]): ToolDefinition[] {
  return [...defs].sort((a, b) => (a.function.name < b.function.name ? -1 : a.function.name > b.function.name ? 1 : 0));
}

/** The definitions the model is offered: the server's file tools, then the app's own, each group by name (stores/tools.svelte.ts getEnabledToolsForLLM). */
export async function v1Definitions(modelUrl: string, fetchImpl?: typeof fetch): Promise<ToolDefinition[]> {
  const server = (await listServerTools(modelUrl, fetchImpl)).filter((t) => V1_SERVER_TOOLS.includes(t.name));
  const missing = V1_SERVER_TOOLS.filter((name) => !server.some((t) => t.name === name));

  if (missing.length) throw new Error(`llama-server does not serve ${missing.join(", ")}: start it with --tools read_file,file_glob_search,grep_search`);

  const serverDefs = server.flatMap((t) => (isToolDefinition(t.definition) ? [t.definition] : []));
  // get_datetime (the date: --date, or the clock) is the one piece that stands in for a date line in the prompt: the app has none (docs/plans/agent-core-cli.md)
  const own = [...buildNotebookToolDefinitions(), buildSearchChatsToolDefinition(), buildGetDatetimeToolDefinition()];

  return [...sortedByName(serverDefs), ...sortedByName(own)];
}

/** The server's own definition, passed on as it came (its key order and every field are part of the request): only a shape check. */
function isToolDefinition(definition: JsonObject): definition is JsonObject & ToolDefinition {
  const fn = definition.function;

  return definition.type === "function" && isRecord(fn) && typeof fn.name === "string";
}

function parseArguments(json: string): JsonObject | null {
  if (!json.trim()) return {};

  const parsed = tryParseJson(json);

  return parsed !== null && isRecord(parsed) ? parsed : null;
}

function blocked(content: string): ToolResult {
  return { content, durationMs: 0, isError: true };
}

/** One run's tools. The guards are per run, as the app makes fresh ones in runAgenticFlow. */
export function createRunTools(definitions: ToolDefinition[], env: ToolEnv): Tool[] {
  const loopGuard = new LoopGuard();
  const budget = new MemoryBudget();

  const dispatch = async (name: string, args: JsonObject, call: ToolCall, signal?: AbortSignal): Promise<ToolOutput> => {
    if (isNotebookTool(name)) return runNotebookTool(env.store, name, args, env.conversationId, signal);

    if (name === BuiltInTool.BROWSER_SEARCH_CHATS) return runSearchChats(env.store, args, env.conversationId, signal);

    if (name === BuiltInTool.BROWSER_GET_DATETIME) return { content: datetimeToolContent(env.clock(), Intl.DateTimeFormat().resolvedOptions().timeZone), isError: false };

    return runServerTool(env.modelUrl, name, args, { conversationId: env.conversationId, cwd: env.folder, fetchImpl: env.fetchImpl, signal });
  };

  const execute = async (call: ToolCall, signal?: AbortSignal): Promise<ToolResult> => {
    const name = call.function.name;
    const argsJson = call.function.arguments;
    const args = parseArguments(argsJson);
    const isFile = V1_SERVER_TOOLS.includes(name);

    // the owner's own live data is never reachable, whether or not a folder is open and whatever the path is
    if (isFile && args) {
      const live = blockedLivePaths(name, { path: typeof args.path === "string" ? args.path : undefined }, { folder: env.folder, home: env.home, live: env.live });

      if (live.length) return blocked(`Blocked: ${live.join(", ")} is the owner's live Margin data, which margin-cli never reads or writes. Do not try another way around this.`);
    }

    // the store's private files (other chats, the database) are never reachable: no folder guard is needed to say so
    if (isFile && args) {
      const root = env.notes.dataDir;
      const path = typeof args.path === "string" ? args.path : undefined;
      const hits = root
        ? blockedPrivatePaths(name, { path }, { aliases: env.notes.aliases, allowed: env.notes.allowed, dataDir: root, folder: env.folder, home: env.home })
        : [];

      if (hits.length) {
        return blocked(`Blocked: ${hits.join(", ")} is private to the chat app (it holds other chats). You may use this chat's own saved files and the notes your instructions name (yours, your project's, and this chat's). Do not try another way around this.`);
      }
    }

    const verdict = loopGuard.check(name, argsJson);

    if (verdict.action !== "run") return blocked(REPEAT_BLOCKED_MESSAGE(name, verdict.action === "block" ? verdict.times : 3));

    if (!args) return blocked(`Error: the arguments of ${name} are not a JSON object.`);

    // the store looks where the call really leads (links, .., ~, case) and whether the folder is still there
    if (isFile && env.folder) {
      const answer = await env.store.folderGuard(env.conversationId, name, args, env.folder, call.id);

      if (answer?.verdict === "blocked") {
        return blocked(answer.reason ? `Not written: ${answer.reason}` : `Blocked: ${answer.blocked.join(", ")} is private to the chat app (it holds other chats).`);
      }

      // "ask": the app would put a card in front of the person; a headless run has nobody to ask
      if (answer?.verdict === "ask") {
        return blocked(`Blocked: ${asStrings(answer.blocked).join(", ") || "that path"} is outside the folder this chat was opened on, and margin-cli cannot ask for approval.`);
      }
    }

    const overBudget = budget.charge(name, argsJson);

    if (overBudget) return blocked(overBudget);

    const output = await dispatch(name, args, call, signal);

    loopGuard.record(name, argsJson, output.content);

    if (output.isError) budget.refund(name, argsJson);

    return { content: output.content, isError: output.isError };
  };

  return definitions.map((definition) => ({ definition, execute: (call, context) => execute(call, context.signal) }));
}
