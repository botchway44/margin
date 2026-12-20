// The chat store over HTTP, the part every endpoint shares: one request, the tables, the page token.
import type { StorePorts } from "@margin/agent-core";
import { refuseLiveUrl } from "./guard.js";
import { asString, isRecord, tryParseJson, type JsonObject, type JsonValue } from "./json.js";
import { applyPatch, expectMet, type PatchOp } from "./row-patch.js";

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
interface Call {
  method?: "GET" | "POST" | "DELETE";
  body?: JsonValue;
  /** the read channel: the store refuses every write on the request (store/src/chatstore/read_channel.py) */
  read?: boolean;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export class StoreHttp {
  /** Set once a store answered "unknown action: patch" (it was started before the row patch): every later patch is a get + put. */
  private patchUnsupported = false;
  /** Told once when a store has no patch action (the command can print it); set by the command, silent by default. */
  notice: (text: string) => void = () => {};
  private token: Promise<string> | null = null;
  readonly url: string;

  constructor(url: string) {
    this.url = url.replace(/\/+$/, "");

    refuseLiveUrl(this.url, "the store");
  }

  /**
   * Proves this is a store `margin-cli stack` started: only such a store gives the page token to margin-cli's origin. Every command asks it before anything
   * else, so a live store on another port (a tunnel, a forward) is never written to by mistake.
   */
  async identify(): Promise<void> {
    await this.pageToken();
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

  /** Inserts new rows; the store refuses (409) an id it already has. */
  async addRows(table: string, docs: JsonObject[]): Promise<void> {
    if (docs.length) await this.call(`/api/${table}/add`, { body: { docs } });
  }

  async deleteRows(table: string, ids: string[]): Promise<void> {
    if (ids.length) await this.call(`/api/${table}/delete`, { body: { ids } });
  }

  /**
   * Changes fields of rows with ONE request the store applies under its own lock (`POST /api/<table>/patch`): nothing is read here, so a row
   * the app saved in between is never overwritten with a stale copy. Answers 1 or 0 for each op (0: the row is not there). An `expect` that
   * does not hold throws StoreError 409 and nothing is written. A store without the action gets get + merge + put instead (as before).
   */
  async patchRows(table: string, ops: PatchOp[]): Promise<number[]> {
    if (ops.length === 0) return [];

    if (!this.patchUnsupported) {
      try {
        const reply = await this.call(`/api/${table}/patch`, { body: { patches: ops } });
        const patched = isRecord(reply) && Array.isArray(reply.patched) ? reply.patched.map(Number) : null;

        if (patched === null || patched.length !== ops.length) throw new StoreError(200, "the store's answer to a patch was not one result per row");

        return patched;
      } catch (error) {
        if (!(error instanceof Error) || !isUnknownPatch(error)) throw error;

        this.patchUnsupported = true;
        this.notice("this chat store is older than margin-cli and has no row patch: chats are saved the slower way (read, change, write the whole row), which can overwrite what the app saves at the same moment");
      }
    }

    return this.patchByPut(table, ops);
  }

  /** Note: the `expect` check here is a read followed by a write, NOT atomic like the store's own; it narrows the race, it cannot close it. */
  private async patchByPut(table: string, ops: PatchOp[]): Promise<number[]> {
    const rows = new Map<string, JsonObject | null>();
    const found = await this.getRows(table, [...new Set(ops.map((op) => op.id))]);

    for (const [index, id] of [...new Set(ops.map((op) => op.id))].entries()) rows.set(id, found[index] ?? null);

    const patched: number[] = [];

    for (const [index, op] of ops.entries()) {
      const row = rows.get(op.id);

      if (!row) {
        patched.push(0);
        continue;
      }

      if (!expectMet(row, op.expect)) throw new StoreError(409, `expected value differs (patch ${index})`);

      applyPatch(row, op);
      patched.push(1);
    }

    await this.putRows(table, [...rows.values()].filter((row): row is JsonObject => row !== null && ops.some((op) => op.id === row.id)));

    return patched;
  }

  async queryRows(table: string, field: string, op: "eq" | "in" | "gte" | "lt" | "between", value: JsonValue, read = false): Promise<JsonObject[]> {
    const rows = await this.call(`/api/${table}/query`, { body: { field, op, value }, read });

    return Array.isArray(rows) ? rows.filter(isRecord) : [];
  }

  // ---- the page token: the app's own page fetches it from its origin; the store gives it to an origin it was told to allow

  private pageToken(): Promise<string> {
    this.token ??= fetch(`${this.url}/api/ui-token`, { headers: { Origin: CLI_ORIGIN, "Sec-Fetch-Site": "same-origin" } })
      .catch((error) => {
        throw new StoreError(0, `the chat store at ${this.url} did not answer: ${error instanceof Error ? error.message : String(error)}`);
      })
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

  /** The store's side of the shared tool code's network ports (@margin/agent-core `StorePorts`): this store's address and page token. */
  storePorts(): StorePorts {
    return {
      fetch,
      pageToken: () => this.pageToken(),
      resetToken: () => {
        this.token = null;
      },
      storeUrl: this.url,
    };
  }

  async uiHeaders(): Promise<Record<string, string>> {
    return { [TOKEN_HEADER]: await this.pageToken() };
  }

}

/** A store started before the row patch answers its table route with 404 "unknown action: patch". */
function isUnknownPatch(error: Error): boolean {
  return error instanceof StoreError && error.status === 404 && /unknown action/i.test(error.message);
}

function bodyField(body: JsonValue | null, field: string): string | undefined {
  return body !== null && isRecord(body) ? asString(body[field]) : undefined;
}
