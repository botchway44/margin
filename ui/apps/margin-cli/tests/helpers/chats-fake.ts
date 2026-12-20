// A fake `fetch` that stands in for the chat store in the chats tests: it answers the read routes of the picker from fixtures and records every request
// (method, path, headers), so a test can assert the reader sent only GETs, only the allowed routes, and never a token. No socket is ever opened.
import type { JsonObject, JsonValue } from "../../src/json.js";

export interface FakeChat {
  id: string;
  name: string;
  lastModified: number;
  workspaceId?: string;
  pinned?: boolean;
}

export interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  redirect: string;
}

export interface FakeOptions {
  chats: FakeChat[];
  workspaces?: { id: string; name: string }[];
  /** the value of the prefs key Margin.notebookPrivateChats; "fail" makes /api/prefs answer 500 */
  prefs?: JsonValue | "fail";
  /** per chat id: its messages, oldest first */
  messages?: Record<string, JsonObject[]>;
  /** when set, every list answer is this status */
  listStatus?: number;
  /** when set, the n-th list request after the first (counting from 1) fails with this status */
  failMoreWith?: number;
}

export interface Fake {
  fetch: typeof fetch;
  calls: Call[];
}

function json(status: number, body: JsonValue): Response {
  return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, status });
}

export function fakeChatsFetch(options: FakeOptions): Fake {
  const calls: Call[] = [];
  const impl = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers: Record<string, string> = {};

    new Headers(init?.headers).forEach((value, key) => void (headers[key] = value));
    calls.push({ headers, method: init?.method ?? "GET", path: `${url.pathname}${url.search}`, redirect: String(init?.redirect) });

    if (init?.signal?.aborted) return Promise.reject(new DOMException("aborted", "AbortError"));

    const q = url.searchParams;

    if (url.pathname === "/api/conversations") {
      if (options.listStatus !== undefined) return Promise.resolve(json(options.listStatus, { error: "store said no" }));

      if (options.failMoreWith !== undefined && q.get("cursor") !== null) return Promise.resolve(json(options.failMoreWith, { error: "more broke" }));

      const text = (q.get("q") ?? "").toLowerCase();
      const matching = options.chats.filter((c) => text === "" || c.name.toLowerCase().includes(text) || (options.messages?.[c.id] ?? []).some((m) => String(m.content).toLowerCase().includes(text)));
      const start = Number(q.get("cursor") ?? "0");
      const size = Number(q.get("limit") ?? "100");
      const items: JsonValue[] = matching.slice(start, start + size).map((c) => ({ id: c.id, lastModified: c.lastModified, name: c.name, pinned: c.pinned === true, ...(c.workspaceId === undefined ? {} : { workspaceId: c.workspaceId }) }));
      const more = start + size < matching.length;

      return Promise.resolve(json(200, { hasMore: more, items, nextCursor: more ? String(start + size) : null }));
    }

    if (url.pathname === "/api/workspaces") return Promise.resolve(json(200, { workspaces: (options.workspaces ?? []).map((w) => ({ id: w.id, name: w.name })) }));

    if (url.pathname === "/api/prefs") {
      if (options.prefs === "fail") return Promise.resolve(json(500, { error: "prefs broke" }));

      return Promise.resolve(json(200, { items: options.prefs === undefined ? {} : { "Margin.notebookPrivateChats": options.prefs } }));
    }

    const messages = /^\/api\/conversations\/([^/]+)\/messages$/.exec(url.pathname);

    if (messages) {
      const id = decodeURIComponent(messages[1] ?? "");
      const all = options.messages?.[id];

      if (all === undefined) return Promise.resolve(json(404, { error: "that chat is not here" }));

      const end = Number(q.get("cursor") ?? String(all.length));
      const begin = Math.max(0, end - Number(q.get("limit") ?? "50"));

      return Promise.resolve(json(200, { hasMore: begin > 0, items: all.slice(begin, end), nextCursor: begin > 0 ? String(begin) : null }));
    }

    return Promise.resolve(json(404, { error: "not found" }));
  };

  return { calls, fetch: impl };
}

/** n chats, newest first, named "chat 1".. */
export function manyChats(n: number): FakeChat[] {
  return Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, lastModified: 1_700_000_000_000 - i * 60_000, name: `chat ${i + 1}` }));
}

export const msg = (role: string, content: string, extra: JsonObject = {}): JsonObject => ({ content, id: `m-${role}-${content.length}`, role, ...extra });
