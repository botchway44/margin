// The chat store over HTTP, the endpoints the app's own services call (ui/apps/chat/src/lib/services). Every answer is narrowed, never cast.
import type { BlockPin, CoreConversation, CoreMessage } from "@margin/agent-core";
import { asNumber, asString, asStrings, isRecord, type JsonObject, type JsonValue } from "./json.js";
import { LiveRefusal } from "./guard.js";
import { StoreError, StoreHttp } from "./store-http.js";
import { toBlockPins, toCoreConversation, toCoreMessage } from "./store-docs.js";

export { CLI_ORIGIN, StoreError } from "./store-http.js";

/** One folder of the chat as the store lists it (`folderList` of `GET /api/memory`): `always` and the working folder are open, `ask` needs the person's yes. */
export interface ChatFolderEntry {
  path: string;
  label: string;
  access: "always" | "ask";
  working: boolean;
  attached: boolean;
}

export interface MemoryNotes {
  text: string;
  folderText: string;
  /** every folder the chat has (the working folder, the project's attached folders), as data: where the file tools may reach */
  folderList: ChatFolderEntry[];
  episodesDir: string | null;
  dataDir: string | null;
  allowed: string[];
  aliases: string[];
  project: boolean;
}

function toFolderList(value: JsonValue | undefined): ChatFolderEntry[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (!isRecord(item)) return [];

    const path = asString(item.path);
    const access = item.access === "always" || item.access === "ask" ? item.access : null;

    return path === undefined || access === null ? [] : [{ access, attached: item.attached === true, label: asString(item.label) ?? path, path, working: item.working === true }];
  });
}

export interface Summary {
  summary: string;
  /** who wrote it, when the store says (never guessed) */
  model?: string;
}

export interface EpisodeMessage {
  role: string;
  content: string;
  id?: string;
  timestamp?: number;
  toolCalls?: string;
  toolCallId?: string;
}

export interface EpisodeResult {
  ledger: string;
  manifest: string;
}

export interface ObserveMessage {
  id: string;
  role: string;
  content: string;
  timestamp: number;
  toolCalls?: string;
  toolCallId?: string;
}

export interface ObserveOutcome {
  added: number;
  moved: number;
  skipped: string | null;
}

export interface GuardVerdict {
  verdict: "allow" | "ask" | "blocked";
  blocked: string[];
  /** the folder the store judged from (the one sent, else the chat's own work folder); "" from a store that does not say */
  folder: string;
  reason: string;
  paths: { path: string; dir: string }[];
}

/** `GET /api/shell/mode`: the fence is usable, the store is headless, it reports survivors, and the grants the owner gave it at launch (names only) */
export interface ShellMode {
  available: boolean;
  headless: boolean;
  survivorReport: boolean;
  grants: string[];
}

export interface ConsolidationJob {
  id: string;
  state: string;
  approved: boolean;
  enabled: boolean;
}

export class StoreClient extends StoreHttp {
  private folderRefused: string | null = null;

  /** Set when the folder guard answered 409: the store refuses the working folder (a process or a nested repository from an earlier command). */
  folderRefusal(): string | null {
    return this.folderRefused;
  }

  async conversation(id: string, read = false): Promise<CoreConversation | null> {
    const rows = await this.call("/api/conversations/get", { body: { ids: [id] }, read });

    return Array.isArray(rows) ? toCoreConversation(rows[0]) : null;
  }

  async conversations(ids: string[], read = false): Promise<CoreConversation[]> {
    const rows = await this.call("/api/conversations/get", { body: { ids }, read });

    return Array.isArray(rows) ? rows.flatMap((row) => toCoreConversation(row) ?? []) : [];
  }

  /** `POST /api/chatfolder {convId}`: the folder of the chat's own to work in (<chat folder>/work), made if missing (services/chat-folder.ts). */
  async chatFolder(convId: string): Promise<string> {
    const body = await this.call("/api/chatfolder", { body: { convId } });
    const path = isRecord(body) ? asString(body.path) : undefined;

    if (!path) throw new StoreError(200, "the store did not say where the chat's folder is");

    return path;
  }

  /** The folder the chat was given (`cwd` of its row), if any. */
  async conversationCwd(convId: string): Promise<string | undefined> {
    const [row] = await this.getRows("conversations", [convId]);

    return row ? asString(row.cwd) || undefined : undefined;
  }

  /** The chats of the asking chat's workspace, itself included (services/search-chats.service.ts loadWorkspaceChats): a chat with no workspace shares the pool of chats that have none. */
  async workspaceChats(askingId: string, read = false): Promise<CoreConversation[]> {
    const rows = await this.call("/api/conversations", { read });
    const all = Array.isArray(rows) ? rows.filter(isRecord) : [];
    const asking = all.find((row) => row.id === askingId);

    if (!asking) return [];

    return all.filter((row) => asString(row.workspaceId) === asString(asking.workspaceId)).flatMap((row) => toCoreConversation(row) ?? []);
  }

  async messagesOf(convIds: string[], read = false): Promise<CoreMessage[]> {
    const rows = await this.queryRows("messages", "convId", "in", convIds, read);

    return rows.flatMap((row) => toCoreMessage(row) ?? []);
  }

  /** `POST /api/workspaces/create {name}`: a project. A chat only finds the chats of its own workspace (search_chats), and the store gives each loose chat a workspace of its own. */
  async createProject(name: string): Promise<string> {
    const body = await this.call("/api/workspaces/create", { body: { name }, headers: await this.uiHeaders() });
    const id = isRecord(body) ? asString(body.id) : undefined;

    if (!id) throw new StoreError(200, "the store did not say which project it made");

    return id;
  }

  // ---- memory, notebook, search

  /** `start`: the real path of the folder margin was started in; the store lists it as the working folder of the chat (the app sends none). */
  async memory(conv: string | undefined, windowTokens: number | null, start?: string): Promise<MemoryNotes> {
    const query = [conv ? `conv=${encodeURIComponent(conv)}` : "", windowTokens ? `window=${Math.floor(windowTokens)}` : "", start ? `start=${encodeURIComponent(start)}` : ""].filter(Boolean).join("&");
    const body = await this.call(`/api/memory${query ? `?${query}` : ""}`);
    const row = isRecord(body) ? body : {};

    return {
      aliases: asStrings(row.aliases),
      allowed: asStrings(row.allowed),
      dataDir: asString(row.dataDir) ?? null,
      episodesDir: asString(row.episodesDir) ?? null,
      folderList: toFolderList(row.folderList),
      folderText: asString(row.folderText) ?? "",
      project: row.project === true,
      text: asString(row.text) ?? "",
    };
  }

  /** A notebook read (the tools: the read channel). */
  notebook(query: string, signal?: AbortSignal): Promise<JsonValue> {
    return this.call(`/api/notebook?${query}`, { read: true, signal });
  }

  async notebookSync(conv: string, messages: JsonValue[]): Promise<void> {
    await this.call("/api/notebook/sync", { body: { conv, messages } });
  }

  async notebookSummarize(conv: string): Promise<void> {
    await this.call("/api/notebook/summarize", { body: { conv } });
  }

  /** `GET /api/search/messages`: the ranked word search (FTS5). Returns the raw `items`. */
  async searchMessages(query: URLSearchParams, signal?: AbortSignal): Promise<JsonValue[]> {
    const body = await this.call(`/api/search/messages?${query}`, { read: true, signal });

    return isRecord(body) && Array.isArray(body.items) ? body.items : [];
  }

  // ---- compaction

  /** `POST /api/summarize` (services/summary.ts). `fallback` is true when no summary model is set up at all. */
  async summarize(messages: JsonValue[], prompt: string, signal?: AbortSignal): Promise<Summary> {
    const body = await this.call("/api/summarize", { body: { messages, prompt }, signal });
    const row = isRecord(body) ? body : {};
    const summary = asString(row.summary);

    if (!summary?.trim()) throw new StoreError(200, "the summary model returned nothing");

    const model = asString(row.model);

    return { summary, ...(model ? { model } : {}) };
  }

  /** `POST /api/episodes` (services/episodes.ts): best effort, never throws for a failed save. */
  async saveEpisode(convId: string, title: string, index: number, messages: EpisodeMessage[], summary: string): Promise<EpisodeResult> {
    try {
      const body = await this.call("/api/episodes", { body: { convId, index, messages: messages.map(episodeJson), summary, title } });
      const row = isRecord(body) ? body : {};

      return { ledger: asString(row.ledger) ?? "", manifest: asString(row.manifest) ?? "" };
    } catch (error) {
      if (error instanceof StoreError) return { ledger: "", manifest: "" };

      throw error;
    }
  }

  /** The most conversation the chosen summary writer can take, in tokens; Infinity when none is said (services/summary-limit.ts). */
  async summaryInputLimit(): Promise<number> {
    try {
      const body = await this.call("/api/summarizer");
      const state = isRecord(body) ? body : {};
      const chosen = asString(state.provider);
      const providers = Array.isArray(state.providers) ? state.providers.filter(isRecord) : [];

      return asNumber(providers.find((p) => p.id === chosen)?.inputTokens) ?? Infinity;
    } catch (error) {
      if (error instanceof StoreError) return Infinity;

      throw error;
    }
  }

  // ---- the app's settings file (prefs.json)

  /** `GET /api/prefs`: every saved setting, key to text. */
  async prefs(): Promise<Record<string, string>> {
    const body = await this.call("/api/prefs");
    const items = isRecord(body) ? body.items : undefined;

    return isRecord(items) ? Object.fromEntries(Object.entries(items).flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : []))) : {};
  }

  /** `POST /api/prefs {key, value}`; null removes the key. */
  async setPref(key: string, value: string | null): Promise<void> {
    await this.call("/api/prefs", { body: { key, value }, headers: await this.uiHeaders() });
  }

  /** `GET /api/defaults`: the built-in default principles (services/learning-memory.ts loadDefaults: trimmed, '' when the store has none). */
  async defaultPrinciples(): Promise<string> {
    try {
      const body = await this.call("/api/defaults");

      return isRecord(body) && typeof body.principles === "string" ? body.principles.trim() : "";
    } catch (error) {
      if (error instanceof StoreError) return "";

      throw error;
    }
  }

  // ---- pins

  async pins(conv: string): Promise<BlockPin[]> {
    return toBlockPins(await this.call(`/api/pins?conv=${encodeURIComponent(conv)}`));
  }

  /** `POST /api/pins/observe` (services/pins.service.ts observeReply): the store's code rules read the latest turn. */
  async observePins(conv: string, messages: ObserveMessage[]): Promise<ObserveOutcome> {
    const body = await this.call("/api/pins/observe", { body: { conv, messages: messages.map(observeJson) }, headers: await this.uiHeaders() });
    const row = isRecord(body) ? body : {};

    return {
      added: Array.isArray(row.made) ? row.made.length : 0,
      moved: typeof row.moved === "number" ? row.moved : 0,
      skipped: asString(row.skipped) ?? null,
    };
  }

  // ---- the folder guard

  /** `POST /api/folderguard/check` (services/folder-guard.ts checkToolCall). Null when the store cannot be asked. With no folder the store judges from the chat's own work folder and says which. */
  async folderGuard(convId: string, tool: string, args: JsonObject, folder: string | null, toolCallId: string): Promise<GuardVerdict | null> {
    try {
      const body = await this.call("/api/folderguard/check", { body: { args, convId, ...(folder ? { folder } : {}), tool, toolCallId } });
      const row = isRecord(body) ? body : {};
      const verdict = row.verdict;

      if (verdict !== "allow" && verdict !== "ask" && verdict !== "blocked") return null;

      const paths = Array.isArray(row.paths)
        ? row.paths.flatMap((entry): { path: string; dir: string }[] => {
            if (!isRecord(entry)) return [];
            const path = asString(entry.path);
            const dir = asString(entry.dir);
            return path !== undefined && dir !== undefined ? [{ path, dir }] : [];
          })
        : [];

      return { blocked: asStrings(row.blocked), folder: asString(row.folder) ?? "", paths, reason: asString(row.reason) ?? "", verdict };
    } catch (error) {
      if (error instanceof StoreError) {
        if (error.status === 409) this.folderRefused = error.message;

        return null;
      }

      throw error;
    }
  }

  // ---- the fenced shell (margin-cli --tools shell)

  /** `GET /api/shell/mode`: is the fence usable on this Mac, and was the store started with --headless-shell? Null for any answer that is not exactly that: a store that cannot say is not trusted. */
  async shellMode(): Promise<ShellMode | null> {
    this.refuseInLiveStore("the shell fence");

    try {
      const body = await this.call("/api/shell/mode", { headers: await this.uiHeaders() });

      return isRecord(body) && typeof body.available === "boolean" && typeof body.headless === "boolean" ? { available: body.available, headless: body.headless, grants: asStrings(body.grants), survivorReport: body.survivorReport === true } : null;
    } catch (error) {
      if (error instanceof StoreError) return null;

      throw error;
    }
  }

  /** `POST /api/workspace {path}`: the folder the shell starts in and may write (null clears it). Returns the real path the store keeps, or null when cleared. */
  async setOpenedFolder(path: string | null): Promise<string | null> {
    this.refuseInLiveStore("the opened folder");

    const body = await this.call("/api/workspace", { body: { path }, headers: await this.uiHeaders() });

    return isRecord(body) ? (asString(body.path) ?? null) : null;
  }

  /** `GET /api/workspace/remembered`: the folder the store has open now (read from its file each time; null when none or when it is gone). */
  async openedFolder(): Promise<string | null> {
    this.refuseInLiveStore("the opened folder");

    const body = await this.call("/api/workspace/remembered");

    return isRecord(body) ? (asString(body.path) ?? null) : null;
  }

  /** The page's opened folder and the shell's routes are ONE global shared with the app: the CLI never calls them on the owner's live store (S3 runs commands in a store of its own). */
  private refuseInLiveStore(what: string): void {
    if (this.isLive) throw new LiveRefusal(`${what} is not used in the live store: margin never changes the folder the app has open, and the shell runs in a store of its own (start with --own-store)`);
  }

  private async shellHeaders(conv: string): Promise<Record<string, string>> {
    return { ...(await this.uiHeaders()), "x-conversation-id": conv };
  }

  /** `GET /api/shell/jobs`: the ids of this chat's commands that are still running. */
  async shellJobs(conv: string): Promise<number[]> {
    this.refuseInLiveStore("the shell's jobs");

    const body = await this.call("/api/shell/jobs", { headers: await this.shellHeaders(conv) });
    const jobs = isRecord(body) && Array.isArray(body.jobs) ? body.jobs : [];

    return jobs.flatMap((job) => (isRecord(job) && typeof job.id === "number" ? [job.id] : []));
  }

  /** `DELETE /api/shell/jobs?id=`: stop one running command (its process group is killed). */
  async stopShellJob(conv: string, id: number): Promise<void> {
    this.refuseInLiveStore("the shell's jobs");

    await this.call(`/api/shell/jobs?id=${id}`, { headers: await this.shellHeaders(conv), method: "DELETE" });
  }

  // ---- the scheduled "Learn from my chats" job (me/)

  /** `GET /api/memory/learned`: the built-in consolidation job, looked up by the store, with its id. */
  async consolidationJob(): Promise<ConsolidationJob | null> {
    const body = await this.call("/api/memory/learned");
    const job = isRecord(body) ? body.job : undefined;

    if (!isRecord(job)) return null;

    const id = asString(job.id);

    return id ? { approved: job.approved === true, enabled: job.enabled === true, id, state: asString(job.state) ?? "" } : null;
  }

  /** `POST /api/schedule/run {id}`: the store itself refuses a job the person has not approved. */
  async runJob(id: string): Promise<JsonValue> {
    return this.call("/api/schedule/run", { body: { id } });
  }
}

function episodeJson(m: EpisodeMessage): JsonObject {
  return { content: m.content, role: m.role, ...(m.id ? { id: m.id } : {}), ...(m.timestamp ? { timestamp: m.timestamp } : {}), ...(m.toolCalls ? { toolCalls: m.toolCalls } : {}), ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}) };
}

function observeJson(m: ObserveMessage): JsonObject {
  return { content: m.content, id: m.id, role: m.role, timestamp: m.timestamp, ...(m.toolCalls ? { toolCalls: m.toolCalls } : {}), ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}) };
}

function bodyField(body: JsonValue | null, field: string): string | undefined {
  return body !== null && isRecord(body) ? asString(body[field]) : undefined;
}
