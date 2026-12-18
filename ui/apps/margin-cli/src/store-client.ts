// The chat store over HTTP, the endpoints the app's own services call (ui/apps/chat/src/lib/services). Every answer is narrowed, never cast.
import type { BlockPin, CoreConversation, CoreMessage } from "@margin/agent-core";
import { refuseLiveUrl } from "./guard.js";
import { asNumber, asString, asStrings, isRecord, tryParseJson, type JsonObject, type JsonValue } from "./json.js";
import { toBlockPins, toCoreConversation, toCoreMessage } from "./store-docs.js";

/** The origin a store started by `margin-cli stack` allows for the page token (the app's own page asks for it from its origin). */
export const CLI_ORIGIN = "http://margin-cli.localhost";
const TOKEN_HEADER = "x-margin-ui";
const READ_HEADER = "x-margin-access";

export class StoreError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "StoreError";
  }
}

/** `GET /api/memory?conv=`: the notes that go in the system message, and the folders this chat may touch. */
export interface MemoryNotes {
  text: string;
  folderText: string;
  episodesDir: string | null;
  dataDir: string | null;
  allowed: string[];
  aliases: string[];
  project: boolean;
}

export interface Summary {
  summary: string;
  model: string;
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
  reason: string;
}

export interface ConsolidationJob {
  id: string;
  state: string;
  approved: boolean;
  enabled: boolean;
}

interface Call {
  method?: "GET" | "POST";
  body?: JsonValue;
  /** the read channel: the store refuses every write on the request (store/src/chatstore/read_channel.py) */
  read?: boolean;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export class StoreClient {
  private token: Promise<string> | null = null;
  readonly url: string;

  constructor(url: string, options: { allowLive?: boolean } = {}) {
    this.url = url.replace(/\/+$/, "");

    if (!options.allowLive) refuseLiveUrl(this.url, "the store");
  }

  /** One request. Returns the parsed body; a non-2xx answer throws a StoreError with the store's own words. */
  async call(path: string, options: Call = {}): Promise<JsonValue> {
    const headers: Record<string, string> = { ...options.headers };

    if (options.body !== undefined) headers["content-type"] = "application/json";

    if (options.read) headers[READ_HEADER] = "read";

    let response: Response;

    try {
      response = await fetch(`${this.url}${path}`, {
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        headers,
        method: options.method ?? (options.body === undefined ? "GET" : "POST"),
        signal: options.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;

      throw new StoreError(0, `the chat store at ${this.url} did not answer: ${(error instanceof Error ? error.message : String(error))}`);
    }

    const text = await response.text();
    const body = text ? tryParseJson(text) : null;

    if (!response.ok) {
      const words = bodyField(body, "error");

      throw new StoreError(response.status, words ?? `the chat store said ${response.status}`);
    }

    return body ?? text;
  }

  health(): Promise<JsonValue> {
    return this.call("/health");
  }

  /** The store's build id, for run_start. */
  async build(): Promise<string | undefined> {
    const body = await this.health();

    return isRecord(body) ? (asString(body.build) ?? asString(body.buildId)) : undefined;
  }

  // ---- tables: POST /api/<table>/{get,put,query}

  async getRows(table: string, ids: string[]): Promise<(JsonObject | null)[]> {
    const rows = await this.call(`/api/${table}/get`, { body: { ids } });

    return Array.isArray(rows) ? rows.map((row) => (isRecord(row) ? row : null)) : [];
  }

  async putRows(table: string, docs: JsonObject[]): Promise<void> {
    if (docs.length) await this.call(`/api/${table}/put`, { body: { docs } });
  }

  async queryRows(table: string, field: string, op: "eq" | "in" | "gte" | "lt" | "between", value: JsonValue, read = false): Promise<JsonObject[]> {
    const rows = await this.call(`/api/${table}/query`, { body: { field, op, value }, read });

    return Array.isArray(rows) ? rows.filter(isRecord) : [];
  }

  async conversation(id: string, read = false): Promise<CoreConversation | null> {
    const rows = await this.call("/api/conversations/get", { body: { ids: [id] }, read });

    return Array.isArray(rows) ? toCoreConversation(rows[0]) : null;
  }

  async conversations(ids: string[], read = false): Promise<CoreConversation[]> {
    const rows = await this.call("/api/conversations/get", { body: { ids }, read });

    return Array.isArray(rows) ? rows.flatMap((row) => toCoreConversation(row) ?? []) : [];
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

  // ---- the page token: the app's own page fetches it from its origin; the store gives it to an origin it was told to allow

  private pageToken(): Promise<string> {
    this.token ??= fetch(`${this.url}/api/ui-token`, { headers: { Origin: CLI_ORIGIN, "Sec-Fetch-Site": "same-origin" } })
      .then(async (response) => {
        const body = tryParseJson(await response.text());
        const token = bodyField(body, "token");

        if (!response.ok || !token) throw new StoreError(response.status, `the store would not give margin-cli its page token (start it with \`margin-cli stack\`, which allows ${CLI_ORIGIN})`);

        return token;
      })
      .catch((error) => {
        this.token = null;
        throw error;
      });

    return this.token;
  }

  private async withToken(): Promise<Record<string, string>> {
    return { [TOKEN_HEADER]: await this.pageToken() };
  }

  /** `POST /api/workspaces/create {name}`: a project. A chat only finds the chats of its own workspace (search_chats), and the store gives each loose chat a workspace of its own. */
  async createProject(name: string): Promise<string> {
    const body = await this.call("/api/workspaces/create", { body: { name }, headers: await this.withToken() });
    const id = isRecord(body) ? asString(body.id) : undefined;

    if (!id) throw new StoreError(200, "the store did not say which project it made");

    return id;
  }

  // ---- memory, notebook, search

  async memory(conv: string | undefined, windowTokens: number | null): Promise<MemoryNotes> {
    const query = [conv ? `conv=${encodeURIComponent(conv)}` : "", windowTokens ? `window=${Math.floor(windowTokens)}` : ""].filter(Boolean).join("&");
    const body = await this.call(`/api/memory${query ? `?${query}` : ""}`);
    const row = isRecord(body) ? body : {};

    return {
      aliases: asStrings(row.aliases),
      allowed: asStrings(row.allowed),
      dataDir: asString(row.dataDir) ?? null,
      episodesDir: asString(row.episodesDir) ?? null,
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

    return { model: asString(row.model) ?? "summary", summary };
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

  // ---- pins

  async pins(conv: string): Promise<BlockPin[]> {
    return toBlockPins(await this.call(`/api/pins?conv=${encodeURIComponent(conv)}`));
  }

  /** `POST /api/pins/observe` (services/pins.service.ts observeReply): the store's code rules read the latest turn. */
  async observePins(conv: string, messages: ObserveMessage[]): Promise<ObserveOutcome> {
    const body = await this.call("/api/pins/observe", { body: { conv, messages: messages.map(observeJson) }, headers: await this.withToken() });
    const row = isRecord(body) ? body : {};

    return {
      added: Array.isArray(row.made) ? row.made.length : 0,
      moved: typeof row.moved === "number" ? row.moved : 0,
      skipped: asString(row.skipped) ?? null,
    };
  }

  // ---- the folder guard

  /** `POST /api/folderguard/check` (services/folder-guard.ts checkToolCall). Null when the store cannot be asked. */
  async folderGuard(convId: string, tool: string, args: JsonObject, folder: string, toolCallId: string): Promise<GuardVerdict | null> {
    try {
      const body = await this.call("/api/folderguard/check", { body: { args, convId, folder, tool, toolCallId } });
      const row = isRecord(body) ? body : {};
      const verdict = row.verdict;

      if (verdict !== "allow" && verdict !== "ask" && verdict !== "blocked") return null;

      return { blocked: asStrings(row.blocked), reason: asString(row.reason) ?? "", verdict };
    } catch (error) {
      if (error instanceof StoreError) return null;

      throw error;
    }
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
