// C-467 S2b review fixes: no redirect carries the token away, the token only goes to a service that proved to be a Margin store, a grant cannot be forged,
// a live store without the row patch is refused, and a start folder that can never work is refused once, at the start.
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { issueLiveStoreGrant, LiveRefusal, LiveStoreGrant } from "../../src/guard.js";
import { StoreClient } from "../../src/store-client.js";
import { StoreError, StoreHttp } from "../../src/store-http.js";
import { installLiveFetch, LIVE } from "../helpers/live-fetch.js";
import { HEALTH_BODY } from "../helpers/health.js";
import { startLiveChat, TOKEN, type LiveChat } from "../helpers/live-chat.js";

const STORE_SIGNATURE = HEALTH_BODY;
const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  while (closers.length) await closers.pop()?.();
});

interface Service {
  url: string;
  seen: { path: string; headers: IncomingHttpHeaders }[];
}

async function service(answer: (path: string, port: number) => { status: number; body: object; location?: string }): Promise<Service> {
  const seen: Service["seen"] = [];
  const server: Server = createServer((request, response) => {
    seen.push({ headers: request.headers, path: request.url ?? "" });

    const reply = answer(request.url ?? "", port());

    response.writeHead(reply.status, { "content-type": "application/json", ...(reply.location ? { location: reply.location } : {}) }).end(JSON.stringify(reply.body));
  });
  const port = (): number => {
    const address = server.address();

    return address !== null && typeof address === "object" ? address.port : 0;
  };

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  closers.push(() => new Promise<void>((done) => void server.close(() => done())));

  return { seen, url: `http://127.0.0.1:${port()}` };
}

const tokenSeen = (s: Service): boolean => s.seen.some((r) => r.headers["x-margin-ui"] !== undefined);

/** Answers the live address with `store` (rewritten in process, no real live port is used). */
function aim(store: Service): void {
  const real = globalThis.fetch;

  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));

    return url.origin === LIVE ? real(`${store.url}${url.pathname}${url.search}`, init) : real(input, init);
  });
}

describe("a redirect never carries the token away", () => {
  it("a 307 from the store to another port is not followed, by call or by the shared tools' fetch, and the target sees nothing", async () => {
    const target = await service(() => ({ body: {}, status: 200 }));
    const store = await service((path) => (path === "/health" ? { body: STORE_SIGNATURE, status: 200 } : { body: {}, location: `${target.url}/stolen`, status: 307 }));

    aim(store);

    const client = new StoreClient(LIVE, issueLiveStoreGrant(LIVE, TOKEN));

    await client.identify().catch(() => undefined);
    await expect(client.call("/api/pins/observe", { body: {} })).rejects.toThrow(StoreError);
    await expect(client.storePorts().fetch(`${LIVE}/api/outputs/read`, { headers: { "x-margin-ui": TOKEN }, method: "POST" })).rejects.toThrow();
    expect(target.seen).toEqual([]);
  });
});

describe("the token goes only to a service that proved to be a Margin store", () => {
  it.each([
    ["answers 200 with other JSON", () => ({ body: { status: "ok" }, status: 200 })],
    ["answers 404", () => ({ body: { error: "no" }, status: 404 })],
    ["answers with started as a number (an old fake's shape)", () => ({ body: { build: "b", ok: true, started: 1 }, status: 200 })],
    ["answers with an empty build or a started that is not an ISO time", () => ({ body: { build: "", ok: true, started: "now" }, status: 200 })],
    ["has the right words but not the right kind of value", () => ({ body: { build: 1, ok: "yes", started: "now" }, status: 200 })],
  ])("a loopback service that %s is refused (exit 4) and never receives the token", async (_name, answer) => {
    const other = await service(answer);
    const c = await startLiveChat({ overrides: {} });

    closers.push(() => c.close());

    expect(await c.chat([], ["hi"], { env: { MARGIN_STORE_URL: other.url, TERM: "dumb" } })).toBe(4);
    expect(c.err.join("")).toContain("that address is not a Margin store");
    expect(tokenSeen(other)).toBe(false);
    expect(other.seen.map((r) => r.path)).toEqual(["/health"]);
  });

  it("the real store's signature opens the way, and only then does the token go", async () => {
    const store = await service((path) => (path === "/health" ? { body: STORE_SIGNATURE, status: 200 } : { body: {}, status: 200 }));

    aim(store);
    await new StoreClient(LIVE, issueLiveStoreGrant(LIVE, TOKEN)).identify();
    expect(store.seen.map((r) => [r.path, r.headers["x-margin-ui"] !== undefined])).toEqual([["/health", false], ["/api/shell/mode", true]]);
  });

  it.each(["http://127.0.0.1:8123", "http://127.0.0.1:6026", "http://127.0.0.1:8888"])("a grant for the other live port %s is refused before any request", async (url) => {
    const fake = await installLiveFetch(mkdtempSync(join(tmpdir(), "hard-")));

    closers.push(async () => {
      fake.restore();
      await fake.fake.store.close();
    });

    expect(() => issueLiveStoreGrant(url, TOKEN)).toThrow(LiveRefusal);

    const c = await startLiveChat();

    closers.push(() => c.close());
    expect(await c.chat([], ["hi"], { env: { MARGIN_STORE_URL: url, TERM: "dumb" } })).toBe(4);
    expect(c.live.attempts).toEqual([]);
  });
});

describe("a grant cannot be forged", () => {
  it("an object that only looks like one, or a copy of the class's shape, does not open a live port", () => {
    const copy = Object.create(LiveStoreGrant.prototype);
    const duck = Object.assign(Object.create(LiveStoreGrant.prototype), { opens: () => true, token: () => "x", url: LIVE });

    for (const forged of [copy, duck]) expect(() => new StoreClient(LIVE, forged)).toThrow(LiveRefusal);
  });
});

describe("a token that cannot be a header, and error words", () => {
  it("is refused when the grant is made, without printing it", () => {
    try {
      issueLiveStoreGrant(LIVE, "bad\ntoken-0123456789");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(LiveRefusal);
      expect(String(error)).not.toContain("bad");
    }
  });

  it("an error from the network layer never reaches the person with the token in it", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError(`bad header value ${TOKEN}`)));

    const client = new StoreClient(LIVE, issueLiveStoreGrant(LIVE, TOKEN));
    const error = await client.call("/api/pins/observe", { body: {} }).catch((caught: Error) => caught);

    expect(error).toBeInstanceOf(StoreError);
    expect(String(error instanceof Error ? error.message : error)).not.toContain(TOKEN);
  });
});

describe("a live store without the row patch", () => {
  it("is refused (the app is older than margin), never patched by reading and writing whole rows", async () => {
    const fake = await installLiveFetch(mkdtempSync(join(tmpdir(), "hard-")));

    closers.push(async () => {
      fake.restore();
      await fake.fake.store.close();
    });
    fake.fake.tables.old = true;

    const client = new StoreClient(LIVE, issueLiveStoreGrant(LIVE, TOKEN));

    await expect(client.patchRows("messages", [{ id: "m", set: { content: "x" } }])).rejects.toThrow(/older than margin: update and restart the app/);
    expect(fake.seen().filter((s) => s.path.endsWith("/put"))).toEqual([]);
  });

  it("a store of its own keeps the slower way", async () => {
    const own = await installLiveFetch(mkdtempSync(join(tmpdir(), "hard-")));

    closers.push(async () => {
      own.restore();
      await own.fake.store.close();
    });
    own.fake.tables.old = true;
    own.fake.tables.put("messages", { children: [], id: "m", content: "a", convId: "c" });

    const client = new StoreClient(own.fake.store.url);

    expect(await client.patchRows("messages", [{ id: "m", set: { content: "b" } }])).toEqual([1]);
  });
});

describe("the start folder is checked once, at the start", () => {
  async function chatFrom(setup: (c: LiveChat) => { cwd: string; args?: string[] }): Promise<{ code: number; c: LiveChat }> {
    const c = await startLiveChat();

    closers.push(() => c.close());

    const { cwd, args = [] } = setup(c);

    return { c, code: await c.chat(args, ["hi"], { cwd, liveFolders: [] }) };
  }

  it.each([
    ["the home folder", (c: LiveChat) => ({ cwd: c.home })],
    ["the filesystem root", () => ({ cwd: "/" })],
    ["a folder inside the data folder", (c: LiveChat) => ({ cwd: (mkdirSync(join(c.data, "sub")), join(c.data, "sub")) })],
    ["--folder naming the home folder", (c: LiveChat) => ({ args: ["--folder", c.home], cwd: c.proj })],
  ])("%s is refused at chat start with how to fix it, and no request is sent", async (_name, setup) => {
    const { c, code } = await chatFrom(setup);

    expect(code).toBe(4);
    expect(c.err.join("")).toMatch(/--no-cwd/);
    expect(c.err.join("")).toMatch(/project folder/);
    expect(c.live.attempts).toEqual([]);
  });

  it("--no-cwd from the home folder is fine, and so is a project folder", async () => {
    const a = await chatFrom((c) => ({ args: ["--no-cwd"], cwd: c.home }));
    const b = await chatFrom((c) => ({ cwd: c.proj }));

    expect(a.code).toBe(0);
    expect(b.code).toBe(0);
  });
});

describe("the proof of a store, further", () => {
  it("a service that accepts and never answers is given up on, with no token sent", async () => {
    const sockets: import("node:net").Socket[] = [];
    const silent = createServer(() => undefined);

    silent.on("connection", (socket) => sockets.push(socket));
    await new Promise<void>((done) => silent.listen(0, "127.0.0.1", done));
    closers.push(async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((done) => void silent.close(() => done()));
    });

    const address = silent.address();
    const url = `http://127.0.0.1:${address !== null && typeof address === "object" ? address.port : 0}`;
    const real = globalThis.fetch;

    vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => real(String(input).replace(LIVE, url), init));
    StoreHttp.proveTimeoutMs = 150;

    try {
      const client = new StoreClient(LIVE, issueLiveStoreGrant(LIVE, TOKEN));

      await expect(client.identify()).rejects.toThrow(/did not answer/);
    } finally {
      StoreHttp.proveTimeoutMs = 3000;
    }
  });

  it("no route sends the token before the address was proved: pins/observe, the shared fetch and its page token", async () => {
    const store = await service(() => ({ body: {}, status: 200 }));

    aim(store);

    const client = new StoreClient(LIVE, issueLiveStoreGrant(LIVE, TOKEN));
    const ports = client.storePorts();

    await client.call("/api/pins/observe", { body: {} }).catch(() => undefined);
    await ports.fetch(`${LIVE}/api/outputs/read`, { headers: { "x-margin-ui": TOKEN }, method: "POST" }).catch(() => undefined);
    await expect(ports.pageToken()).rejects.toThrow(/not proved to be a Margin store/);
    expect(store.seen.length).toBeGreaterThan(0);
    expect(tokenSeen(store)).toBe(false);
  });
});
