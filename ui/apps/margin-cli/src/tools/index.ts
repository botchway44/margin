// The v1 tool set and the gate every call passes through, in the order of the app's executeTool (stores/agentic/index.svelte.ts):
// private-path block, loop guard, folder guard, memory budget, then the call itself, then the loop guard and budget are told what came back.
import { buildCompactToolDefinition, COMPACT_TOOL, compactToolReply, plannedTokensOf, buildGetDatetimeToolDefinition, buildNotebookToolDefinitions, buildOutputToolDefinitions, blockedLivePaths, blockedPrivatePathsResolved, buildSearchChatsToolDefinition, buildShellToolDefinition, BuiltInTool, datetimeToolContent, isInside, listServerTools, LoopGuard, MemoryBudget, NOTEBOOK_TOOLS, REPEAT_BLOCKED_MESSAGE, runOutputRead, runServerTool, type NotebookToolName, type ToolOutput, unansweredReason } from "@margin/agent-core";
import type { Tool, ToolCall, ToolDefinition, ToolResult } from "@ggml-org/llama-harness";
import { isRecord, tryParseJson, type JsonObject } from "../json.js";
import type { MemoryNotes, StoreClient } from "../store-client.js";
import { runNotebookTool } from "./notebook.js";
import { llamaPorts } from "./ports.js";
import { fsPaths, real, realWalk } from "../guard.js";
import { refusalText, V1_SERVER_TOOLS, WRITE_SERVER_TOOLS } from "./refusal.js";
import { runEditFile, runWriteFile, type FileEdit, type FileWriteEnv } from "./file-write.js";
import { runSearchChats } from "./search-chats.js";
import { createShellRunner, SHELL_TOOL, type ShellEnv } from "./shell.js";

/** An attached folder that asks first. */
export interface AskFolder {
  path: string;
  label: string;
}

export interface ToolEnv {
  store: StoreClient;
  modelUrl: string;
  conversationId: string;
  /** the folder the chat was opened on (`--folder`), or null */
  folder: string | null;
  /** more folders reachable with no prompt (the current folder): reads, and writes with the write group */
  extraRoots: readonly string[];
  /** project folders attached at `ask`: a file tool that reaches into one asks the person first (`askPerson`), once per folder per run */
  askFolders?: readonly AskFolder[];
  /** asks the person (the shell's approval gate) whether a file tool may use an ask-first folder; absent or null: nobody can be asked, the call is refused and says so */
  askPerson?: ((tool: string, target: string, folder: AskFolder, signal?: AbortSignal) => Promise<boolean>) | null;
  notes: MemoryNotes;
  home: string | null;
  /** the date `get_datetime` answers with: `--date`, else the clock (the app answers with its own clock) */
  clock: () => Date;
  /** the owner's live Margin folders (guard.ts liveFolders): no file tool reaches them */
  live: readonly string[];
  /** the live store only: the chat's own folder inside a live folder, open to the file tools (see `LiveScope.allowed`) */
  allowedLiveRoot?: string | null;
  /** the model asked for its context to be compacted (compact_context): the run's compactor answers, and summarizes before the next call only when there is little room left */
  compact?: (plannedTokens: number) => { reply: string };
  /** `--tools files-write`: write_file and edit_file run (inside the chat's work folder only) */
  write: boolean;
  /** `--tools shell`: where and how exec_shell_command runs (tools/shell.ts); absent: the tool is not offered */
  shell?: ShellEnv | null;
  /** the repeat guard said stop (the third blocked call in a row): the run ends after this step, as the app ends it (stores/agentic: loopStopped) */
  onLoopStop?: () => void;
  fetchImpl?: typeof fetch;
}

function isNotebookTool(name: string): name is NotebookToolName {
  return NOTEBOOK_TOOLS.some((t) => t === name);
}

function sortedByName(defs: ToolDefinition[]): ToolDefinition[] {
  return [...defs].sort((a, b) => (a.function.name < b.function.name ? -1 : a.function.name > b.function.name ? 1 : 0));
}

export interface ToolOptions {
  /** `--tools files-write` */
  write: boolean;
  /** `--tools shell`: the shell tool (`exec_shell_command`), which needs `write` */
  shell: boolean;
  /** off with `--no-search-chats`: the app switches it off for a chat made from the page (migration.service.ts), so the owner's choice is a flag */
  searchChats: boolean;
}

/** The definitions the model is offered: the server's file tools, then the app's own, each group by name (stores/tools.svelte.ts getEnabledToolsForLLM). */
export async function v1Definitions(modelUrl: string, options: ToolOptions, fetchImpl?: typeof fetch): Promise<ToolDefinition[]> {
  if (options.shell && !options.write) throw new Error("the shell tool needs the write group");

  const wanted = options.write ? [...V1_SERVER_TOOLS, ...WRITE_SERVER_TOOLS] : V1_SERVER_TOOLS;
  const server = (await listServerTools(llamaPorts(modelUrl, fetchImpl))).filter((t) => wanted.includes(t.name));
  const missing = wanted.filter((name) => !server.some((t) => t.name === name));

  if (missing.length) throw new Error(`llama-server does not serve ${missing.join(", ")}: start it with --tools ${wanted.join(",")}`);

  const served = server.flatMap((t) => (isToolDefinition(t.definition) ? [t.definition] : []));
  // the app adds the shell to the server's tools before it sorts them (withFencedShell, then the by-name sort): edit_file, exec_shell_command, file_glob_search
  const serverDefs = options.shell ? [...served, buildShellToolDefinition()] : served;
  // get_datetime (the date: --date, or the clock) is the one piece that stands in for a date line in the prompt: the app has none (the agent-core-cli plan (not in this repo))
  const own = [...buildNotebookToolDefinitions(), ...buildOutputToolDefinitions(), buildCompactToolDefinition(), ...(options.searchChats ? [buildSearchChatsToolDefinition()] : []), buildGetDatetimeToolDefinition()];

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

/** The two local file tools' arguments, checked field by field (no casts): null when the shape is wrong. */
function writeFileCall(args: JsonObject): { path: string; content: string } | null {
  if (typeof args.path !== "string" || typeof args.content !== "string") return null;

  return { path: args.path, content: args.content };
}

function editFileCall(args: JsonObject): { path: string; edits: FileEdit[] } | null {
  if (typeof args.path !== "string" || !Array.isArray(args.edits)) return null;

  const edits: FileEdit[] = [];

  for (const entry of args.edits) {
    if (!isRecord(entry) || typeof entry.old_text !== "string" || typeof entry.new_text !== "string") return null;

    edits.push({ old_text: entry.old_text, new_text: entry.new_text });
  }

  return { path: args.path, edits };
}

function writeEnvOf(env: ToolEnv, opened: readonly string[]): FileWriteEnv {
  return { allowedLiveRoot: env.allowedLiveRoot ?? null, folder: env.folder, extraRoots: [...env.extraRoots, ...opened], home: env.home, live: env.live };
}

/** One run's tools. The guards are per run, as the app makes fresh ones in runAgenticFlow. */
export function createRunTools(definitions: ToolDefinition[], env: ToolEnv): Tool[] {
  const loopGuard = new LoopGuard();
  const budget = new MemoryBudget();

  // ask-first folders the person said yes to in this run (not kept after it)
  const opened: string[] = [];
  const refused = new Set<string>(); // ... and the ones it said no to: not asked again in this run
  const llama = llamaPorts(env.modelUrl, env.fetchImpl);
  const storePorts = env.store.storePorts();

  const dispatch = async (name: string, args: JsonObject, call: ToolCall, cwd: string | null, signal?: AbortSignal): Promise<ToolOutput> => {
    if (isNotebookTool(name)) return runNotebookTool(env.store, name, args, env.conversationId, signal);

    if (name === "output_read") return runOutputRead(storePorts, args, env.conversationId, signal);

    if (name === COMPACT_TOOL) {
      return { content: env.compact?.(plannedTokensOf(args)).reply ?? compactToolReply(), isError: false };
    }

    if (name === BuiltInTool.BROWSER_SEARCH_CHATS) return runSearchChats(env.store, args, env.conversationId, signal);

    if (name === BuiltInTool.BROWSER_GET_DATETIME) return { content: datetimeToolContent(env.clock(), Intl.DateTimeFormat().resolvedOptions().timeZone), isError: false };

    // C-466: with the write group on, write_file and edit_file run here, inside the chat's work folder, instead of at the model server
    if (env.write && name === "write_file") {
      const call = writeFileCall(args);

      if (!call) return { content: "write_file: the arguments must be { path, content }, both strings.", isError: true };

      return runWriteFile(call, writeEnvOf(env, opened));
    }

    if (env.write && name === "edit_file") {
      const call = editFileCall(args);

      if (!call) return { content: "edit_file: the arguments must be { path, edits: [{ old_text, new_text }] }.", isError: true };

      return runEditFile(call, writeEnvOf(env, opened));
    }

    return runServerTool(llama, { conversationId: env.conversationId, cwd, params: args, signal, tool: name });
  };

  const runShell = env.shell ? createShellRunner({ ...env.shell, onLoopStop: env.onLoopStop }, loopGuard, budget) : null;

  const execute = async (call: ToolCall, signal?: AbortSignal, pauseTimeout?: () => () => void): Promise<ToolResult> => {
    const name = call.function.name;

    if (name === SHELL_TOOL && runShell) return runShell(call, signal, pauseTimeout);

    // the file tools run in llama-server, outside the fence: after a command left something running they are off for the rest of the run
    const unsafe = env.shell?.unsafe();

    if (unsafe && (V1_SERVER_TOOLS.includes(name) || WRITE_SERVER_TOOLS.includes(name))) return blocked(`Not run: a shell command in this run left something running that could not be stopped (${unsafe}), so the file tools are switched off for the rest of the run.`);

    const argsJson = call.function.arguments;
    const args = parseArguments(argsJson);
    const isFile = V1_SERVER_TOOLS.includes(name) || (env.write && WRITE_SERVER_TOOLS.includes(name));
    const writes = WRITE_SERVER_TOOLS.includes(name);

    // the owner's own live data is never reachable, whether or not a folder is open and whatever the path is
    if (isFile && args) {
      const live = blockedLivePaths(name, { path: typeof args.path === "string" ? args.path : undefined }, { allowed: env.allowedLiveRoot ?? null, folder: env.folder, home: env.home, live: env.live }, fsPaths);

      if (live.length) return blocked(`Blocked: ${live.join(", ")} is the owner's live Margin data, which margin-cli never reads or writes. Do not try another way around this.`);
    }

    // the store's private files (other chats, the database) are never reachable: no folder guard is needed to say so
    if (isFile && args) {
      const root = env.notes.dataDir;
      const path = typeof args.path === "string" ? args.path : undefined;
      const scope = { aliases: env.notes.aliases, allowed: env.notes.allowed, dataDir: root ?? "", folder: env.folder, home: env.home };
      // the typed path and where the disk leads it (a link in the current folder into the store's folder)
      const hits = blockedPrivatePathsResolved(name, path, scope, fsPaths);

      if (hits.length) {
        return blocked(`Blocked: ${hits.join(", ")} is private to the chat app (it holds other chats). You may use this chat's own saved files and the notes your instructions name (yours, your project's, and this chat's). Do not try another way around this.`);
      }
    }

    const verdict = loopGuard.check(name, argsJson);

    if (verdict.action === "stop") env.onLoopStop?.();

    if (verdict.action !== "run") return blocked(REPEAT_BLOCKED_MESSAGE(name, verdict.action === "block" ? verdict.times : 3));

    if (!args) return blocked(`Error: the arguments of ${name} are not a JSON object.`);

    // a path inside an ask-first attached folder: the person is asked in the terminal (the shell's approval gate); a yes opens that folder for the rest of the run
    if (isFile && env.askFolders && env.askFolders.length > 0 && typeof args.path === "string") {
      const where = realWalk(args.path, env.folder ?? "/", env.home);
      const open = [env.folder, ...env.extraRoots, ...opened].some((root) => root !== null && isInside(where, real(root)));
      const folder = open ? undefined : env.askFolders.find((candidate) => isInside(where, real(candidate.path)));

      if (folder !== undefined) {
        if (!env.askPerson) return blocked(`${writes ? "Not written" : "Not run"}: ${folder.path} (${folder.label}) is attached to this project as ask-first, and this run has nobody to ask (the person is asked only with --tools shell and --shell-approval ask, in a terminal or with --approval-channel stdin-json). Tell the person; do not try another way around this.`);

        const no = `${writes ? "Not written" : "Not run"}: the person did not allow ${folder.path} (${folder.label}). Do not try another way around this, and do not ask again.`;

        if (refused.has(folder.path)) return blocked(no);

        if (!(await env.askPerson(name, where, folder, signal))) return refused.add(folder.path), blocked(no);

        opened.push(folder.path);
      }
    }

    // a write stays inside the chat's work folder and the folders open to it: outside them the app would ask the person, and a headless run has nobody to ask
    if (writes && isFile) {
      const path = typeof args.path === "string" ? args.path : "";
      // where the disk leads the path (links followed, real case), not what it looks like
      const target = env.folder ? realWalk(path, env.folder, env.home) : null;

      if (!env.folder || target === null || ![env.folder, ...env.extraRoots, ...opened].some((root) => isInside(target, real(root)))) return blocked(refusalText(`${name} outside the chat's work folder`, "approvals"));
    }

    // the store looks where the call really leads (links, .., ~, case) and whether the folder is still there. It is asked for every file call, with a folder or
    // without one (it then judges from the chat's own work folder), and FAILS CLOSED: no verdict, no run, for reads and searches as well as writes.
    let cwd = env.folder;

    if (isFile) {
      const answer = await env.store.folderGuard(env.conversationId, name, args, env.folder, call.id);

      if (answer === null) {
        // 409: the store refuses the folder itself (a process or a nested repository from an earlier command): the run stops, as after a survivor
        const refused = env.store.folderRefusal();

        if (refused !== null && env.shell) env.shell.onUnsafe(`the store refuses this folder: ${refused}`, env.shell.grants?.includes("git") !== true);

        return blocked(`${writes ? "Not written" : "Not run"}: ${unansweredReason(name)}`);
      }

      if (answer.verdict === "blocked") {
        return blocked(answer.reason ? `${writes ? "Not written" : "Not run"}: ${answer.reason}` : `Blocked: ${answer.blocked.join(", ")} is private to the chat app (it holds other chats).`);
      }

      // the tool runs from the folder the store judged from, so a relative path means what the store judged
      cwd = answer.folder || env.folder;

      if (!cwd) return blocked(`${writes ? "Not written" : "Not run"}: ${unansweredReason(name)}`);

      // "ask": the app would put a card in front of the person; a headless run has nobody to ask
      // "ask" for a path inside the current folder is no question: it is opened, like the app's opened folder
      // judged on where the path REALLY leads: a link that only looks inside the current folder does not override the store's answer
      const asked = typeof args.path === "string" ? realWalk(args.path, cwd, env.home) : null;
      const inExtra = asked !== null && [...env.extraRoots, ...opened].some((root) => isInside(asked, real(root)));

      if (answer.verdict === "ask" && !inExtra) return blocked(refusalText(`${name} outside the chat's folder`, "approvals"));
    }

    const overBudget = budget.charge(name, argsJson);

    if (overBudget) return blocked(overBudget);

    const output = await dispatch(name, args, call, cwd, signal);

    loopGuard.record(name, argsJson, output.content);

    if (output.isError) budget.refund(name, argsJson);

    return { content: output.content, isError: output.isError };
  };

  return definitions.map((definition) => ({ definition, execute: (call, context) => execute(call, context.signal, context.pauseTimeout) }));
}
