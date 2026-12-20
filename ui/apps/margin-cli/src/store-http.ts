// The chat store over HTTP, the part every endpoint shares: one request, the tables, the page token.
import type { StorePorts } from "@margin/agent-core";
import { LiveRefusal, LiveStoreGrant, refuseLiveUrl } from "./guard.js";
import { asString, isRecord, tryParseJson, type JsonObject, type JsonValue } from "./json.js";
import { applyPatch, expectMet, type PatchOp } from "./row-patch.js";

export const CLI_ORIGIN = "http://margin-cli.localhost";
const TOKEN_HEADER = "x-margin-ui";
const READ_HEADER = "x-margin-access";

/**
 * The routes of the LIVE store that get the page token, and no others (plan C-467 1.2): the pin observer, the output reader and the project maker. The shell
 * routes and `/api/workspace` never get it, and the tables, notes, chat folder and search need none. The one other route is `identify` (a read that proves
 * the token file belongs to this store).
 */
const LIVE_TOKEN_ROUTES: ReadonlySet<string> = new Set(["/api/pins/observe", "/api/outputs/read", "/api/workspaces/create"]);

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
  /** the live store only: send the token on this route although it is not one of `LIVE_TOKEN_ROUTES` (the identify read) */
  allowToken?: boolean;
}

/** The body of the real store's `GET /health` (server.py; held by store/tests/server/test_health_shape.py): the signature a Margin store is proved by. */
function isStoreHealth(body: JsonValue): boolean {
  return isRecord(body) && body.ok === true && typeof body.build === "string" && body.build !== "" && typeof body.started === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(body.started);
}

export class StoreHttp {
  /** how long the proof waits for /health (a local service that accepts and never answers must not hang the chat); tests shorten it */
  static proveTimeoutMs = 3000;

  /** Set once a store answered "unknown action: patch" (it was started before the row patch): every later patch is a get + put. */
  private patchUnsupported = false;
  /** Told once when a store has no patch action (the command can print it); set by the command, silent by default. */
  notice: (text: string) => void = () => {};
  private token: Promise<string> | null = null;
  readonly url: string;
  /** Set only when the grant names exactly this URL: the store is the owner's live one and the token comes from the grant, not from the store. */
  private readonly grant: LiveStoreGrant | null;
  /** Set once the address answered the unauthenticated `/health` with a Margin store's own signature: before that the token is never attached to anything. */
  private proven = false;

  constructor(url: string, grant?: LiveStoreGrant | null) {
    this.url = url.replace(/\/+$/, "");
    this.grant = grant !== undefined && grant !== null && LiveStoreGrant.is(grant) && grant.opens(this.url) ? grant : null;

    if (this.grant === null) refuseLiveUrl(this.url, "the store");
  }

  /** True for the owner's live store (reached with a grant): the CLI then writes only what the app itself would, with the token on a few routes only. */
  get isLive(): boolean {
    return this.grant !== null;
  }

  /**
   * Proves this is a store `margin-cli stack` started: only such a store gives the page token to margin-cli's origin. Every command asks it before anything
   * else, so a live store on another port (a tunnel, a forward) is never written to by mistake.
   */
  async identify(): Promise<void> {
    if (this.grant === null) {
      await this.pageToken();

      return;
    }

    // the live store: FIRST, with no token, ask the address who it is (a store-only route answers with the store's own shape); only a Margin store is ever given the
    // token. Then the read that proves the token file belongs to THIS store (403: the app was restarted since).
    await this.prove();

    try {
      await this.call("/api/shell/mode", { allowToken: true });
    } catch (error) {
      if (error instanceof StoreError && error.status === 403) throw new LiveRefusal("the ui-token file is stale: restart Margin, then start this again");

      throw error;
    }
  }

  private async prove(): Promise<void> {
    if (this.proven) return;

    const body = await this.call("/health", { signal: AbortSignal.timeout(StoreHttp.proveTimeoutMs) }).catch((error) => {
      if (error instanceof StoreError && error.status === 0) throw new LiveRefusal(`that address did not answer (${this.url} gave no answer to /health within ${StoreHttp.proveTimeoutMs / 1000} s; is Margin running?)`);

      if (error instanceof StoreError) throw new LiveRefusal(`that address is not a Margin store (${this.url} did not answer as one)`);

      throw error;
    });

    if (!isStoreHealth(body)) throw new LiveRefusal(`that address is not a Margin store (${this.url} did not answer as one)`);

    this.proven = true;
  }

  /** One request. Returns the parsed body; a non-2xx answer throws a StoreError with the store's own words. */
  async call(path: string, options: Call = {}): Promise<JsonValue> {
    const headers: Record<string, string> = { ...options.headers };

    if (this.grant !== null) this.liveHeaders(path, headers, options.allowToken === true);

    if (options.body !== undefined) headers["content-type"] = "application/json";

    if (options.read) headers[READ_HEADER] = "read";

    let response: Response;

    try {
      response = await fetch(`${this.url}${path}`, {
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        headers,
        method: options.method ?? (options.body === undefined ? "GET" : "POST"),
        redirect: "error",
        signal: options.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;

      // the live store: the words of a network error are never passed on (an invalid header's error repeats its value)
      throw new StoreError(0, `the chat store at ${this.url} did not answer${this.grant === null ? `: ${error instanceof Error ? error.message : String(error)}` : ""}`);
    }

    const text = await response.text();
    const body = text ? tryParseJson(text) : null;

    if (!response.ok) {
      const words = bodyField(body, "error");

      throw new StoreError(response.status, words ?? `the chat store said ${response.status}`);
    }

    return body ?? text;
  }

  /** In the live store the token is attached here and nowhere else: only to the routes that need it, whatever the caller put in the headers. */
  private liveHeaders(path: string, headers: Record<string, string>, allowed: boolean): void {
    delete headers[TOKEN_HEADER];

    if (this.proven && (allowed || LIVE_TOKEN_ROUTES.has(path.split("?")[0] ?? ""))) headers[TOKEN_HEADER] = this.grant?.token() ?? "";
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

        // the live store is written by the app at the same moment: a read-change-write of whole rows could overwrite what the app saves
        if (this.grant !== null) throw new LiveRefusal("your Margin app is older than margin: update and restart the app");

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
    // the live store never hands its token out: it was read from the data folder by the chat command
    if (this.grant !== null) return this.proven ? Promise.resolve(this.grant.token()) : Promise.reject(new LiveRefusal("the live store was not proved to be a Margin store yet: the token is not given out"));

    this.token ??= fetch(`${this.url}/api/ui-token`, { headers: { Origin: CLI_ORIGIN, "Sec-Fetch-Site": "same-origin" }, redirect: "error" })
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
      fetch: this.grant === null ? fetch : (input, init) => this.liveFetch(input, init),
      pageToken: () => this.pageToken(),
      resetToken: () => {
        this.token = null;
      },
      storeUrl: this.url,
    };
  }

  /** The shared tools' own fetch in the live store: the token stays on the routes that need it, and never goes to another host. */
  private liveFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const target = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));

    if (!this.proven || target.origin !== new URL(this.url).origin || !LIVE_TOKEN_ROUTES.has(target.pathname)) headers.delete(TOKEN_HEADER);

    return fetch(input, { ...init, headers, redirect: "error" });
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
