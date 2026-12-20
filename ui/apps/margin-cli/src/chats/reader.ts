// The picker's only way to the store, and it only READS. It has its own injected `fetch` and calls it with the method GET and nothing else (no write method is
// spelled anywhere in this file), only for the routes listed below, never for the page token (`/api/ui-token`) and never with a token header: reading the
// chat list needs none. The store address must be a loopback address (`refuseNonLoopback`). Everything that comes back is cleaned on the way out (clean.ts).
import { refuseNonLoopback } from "../guard.js";
import { asArray, asNumber, asString, isRecord, tryParseJson, type JsonObject, type JsonValue } from "../json.js";
import { cleanText } from "../tui/clean-text.js";
import { CleanLine, CleanRow, type CleanPage, type RowPage } from "./clean.js";

/** the routes the picker may ask for: the table list, a chat's messages (under it), the projects and the settings (for the private list) */
export const ALLOWED_PREFIXES: readonly string[] = ["/api/conversations", "/api/workspaces", "/api/prefs"];
const READ_HEADER = "x-margin-access";
const PRIVATE_KEY = "Margin.notebookPrivateChats";
export const PAGE_SIZE = 100;

/** An error from the store or the way to it; the message is already cleaned, so it is safe to print. */
export class ChatsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(cleanText(message));
    this.name = "ChatsError";
  }
}

interface Meta {
  workspaces: Map<string, string>;
  priv: Set<string>;
}

interface Get {
  /** the store's read channel: it refuses any write on the request (only the table list is on it) */
  read?: boolean;
  signal?: AbortSignal;
}

export interface PageOptions {
  cursor?: string | null;
  query?: string;
  limit?: number;
  signal?: AbortSignal;
}

export interface MessageOptions {
  cursor?: string | null;
  limit: number;
  signal?: AbortSignal;
}

export class ChatsReader {
  readonly url: string;
  private meta: Promise<Meta> | null = null;

  constructor(
    url: string,
    private readonly fetchImpl: typeof fetch,
  ) {
    this.url = url.replace(/\/+$/, "");
    refuseNonLoopback(this.url);
  }

  /** One page of the chat list, newest first. `query` matches names and the words in the chats (the store decides). */
  async page(options: PageOptions): Promise<RowPage> {
    const params = new URLSearchParams({ archived: "0", desc: "1", limit: String(options.limit ?? PAGE_SIZE), order: "lastModified", runs: "0" });

    if (options.cursor) params.set("cursor", options.cursor);

    if (options.query) params.set("q", options.query);

    const body = await this.get(`/api/conversations?${params.toString()}`, { read: true, signal: options.signal });

    if (!isRecord(body)) throw new ChatsError(0, "the store answered something that is not a chat list");

    const meta = await this.metadata();
    const rows: CleanRow[] = [];

    for (const item of asArray(body.items)) {
      const id = isRecord(item) ? asString(item.id) : undefined;

      if (!isRecord(item) || id === undefined) continue;

      const workspaceId = asString(item.workspaceId);

      rows.push(CleanRow.of({ id, lastModified: asNumber(item.lastModified) ?? 0, name: asString(item.name) ?? "", pinned: item.pinned === true, priv: meta.priv.has(id), workspace: workspaceId === undefined ? "" : (meta.workspaces.get(workspaceId) ?? "") }));
    }

    return { nextCursor: body.hasMore === true ? (asString(body.nextCursor) ?? null) : null, rows };
  }

  /** The newest messages of the chat's current branch (a preview), or an older page of it (the transcript): user and assistant text, a tool call as one line. */
  async messages(row: CleanRow, options: MessageOptions): Promise<CleanPage> {
    const params = new URLSearchParams({ limit: String(options.limit) });

    if (options.cursor) params.set("cursor", options.cursor);

    const body = await this.get(`/api/conversations/${encodeURIComponent(row.wireId())}/messages?${params.toString()}`, { signal: options.signal });

    if (!isRecord(body)) throw new ChatsError(0, "the store answered something that is not a message page");

    return { lines: asArray(body.items).flatMap(linesOf), nextCursor: body.hasMore === true ? (asString(body.nextCursor) ?? null) : null };
  }

  /** The project names and the private list, once. A failure of either is no names / no marks: the list itself is what matters. */
  private metadata(): Promise<Meta> {
    this.meta ??= Promise.all([this.workspaces().catch(() => new Map<string, string>()), this.privateIds().catch(() => new Set<string>())]).then(([workspaces, priv]) => ({ priv, workspaces }));

    return this.meta;
  }

  private async workspaces(): Promise<Map<string, string>> {
    const body = await this.get("/api/workspaces", {});
    const names = new Map<string, string>();

    for (const item of isRecord(body) ? asArray(body.workspaces) : []) {
      const id = isRecord(item) ? asString(item.id) : undefined;
      const name = isRecord(item) ? asString(item.name) : undefined;

      if (id !== undefined && name !== undefined) names.set(id, name);
    }

    return names;
  }

  /** the chats listed under the settings key `Margin.notebookPrivateChats` (a list, or a JSON text of one); information only, nothing is hidden by it */
  private async privateIds(): Promise<Set<string>> {
    const body = await this.get("/api/prefs", {});
    const items = isRecord(body) ? body.items : undefined;
    const value = isRecord(items) ? items[PRIVATE_KEY] : undefined;
    const list = typeof value === "string" ? tryParseJson(value) : value;

    return new Set(asArray(list ?? undefined).flatMap((id) => (typeof id === "string" ? [id] : [])));
  }

  /** The ONE request this reader makes: GET, no body, no token. */
  private async get(path: string, options: Get): Promise<JsonValue> {
    if (!ALLOWED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}?`) || path.startsWith(`${prefix}/`))) throw new ChatsError(0, `the picker never asks the store for ${path}`);

    let response: Response;

    try {
      response = await this.fetchImpl(`${this.url}${path}`, { headers: options.read ? { [READ_HEADER]: "read" } : {}, method: "GET", signal: options.signal });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;

      throw new ChatsError(0, `the store at ${this.url} did not answer`);
    }

    const text = await response.text();
    const body = text ? tryParseJson(text) : null;

    if (!response.ok) throw new ChatsError(response.status, (isRecord(body) ? asString(body.error) : undefined) ?? `the store said ${response.status}`);

    return body ?? {};
  }
}

/** the tool names of an assistant message (`toolCalls` is a JSON text of a list of calls) */
function toolNames(value: JsonValue | undefined): string[] {
  const calls = typeof value === "string" ? tryParseJson(value) : value;

  return asArray(calls ?? undefined).flatMap((call) => {
    if (!isRecord(call)) return [];

    const fn: JsonObject | undefined = isRecord(call.function) ? call.function : undefined;
    const name = asString(fn?.name) ?? asString(call.name);

    return name === undefined ? [] : [name];
  });
}

function linesOf(item: JsonValue): CleanLine[] {
  if (!isRecord(item)) return [];

  const text = asString(item.content) ?? "";
  const role = item.role;

  if (role === "user") return text === "" ? [] : [CleanLine.of("you", text)];

  if (role !== "assistant") return [];

  return [...(text === "" ? [] : [CleanLine.of("assistant", text)]), ...toolNames(item.toolCalls).map((name) => CleanLine.of("tool", `(tool: ${name})`))];
}
