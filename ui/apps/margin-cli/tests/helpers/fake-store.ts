// A tiny HTTP server that stands in for the chat store in unit tests: the test says what each path answers, and every request is recorded.
import { createServer, type IncomingMessage } from "node:http";
import { parseJson, type JsonValue } from "../../src/json.js";

export interface Seen {
  method: string;
  path: string;
  body: JsonValue | null;
  headers: Record<string, string | undefined>;
}

export interface FakeStore {
  url: string;
  seen: Seen[];
  close(): Promise<void>;
}

/** `raw` is sent as it is (an NDJSON stream); otherwise `body` is sent as JSON */
export type Answer = { status?: number; body: JsonValue; raw?: string };

function read(request: IncomingMessage): Promise<string> {
  return new Promise((done) => {
    let text = "";

    request.on("data", (c) => (text += c));
    request.on("end", () => done(text));
  });
}

/** `routes` is keyed by "METHOD /path" (no query string); a function answers per request. */
export async function fakeStore(routes: Record<string, Answer | ((seen: Seen) => Answer)>, fallback?: (seen: Seen) => Answer): Promise<FakeStore> {
  const seen: Seen[] = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    const text = await read(request);
    const entry: Seen = {
      body: text ? parseJson(text) : null,
      headers: { origin: request.headers.origin, "sec-fetch-site": request.headers["sec-fetch-site"]?.toString(), "x-margin-access": request.headers["x-margin-access"]?.toString(), "x-margin-ui": request.headers["x-margin-ui"]?.toString() },
      method: request.method ?? "GET",
      path: `${url.pathname}${url.search}`,
    };

    seen.push(entry);

    const route = routes[`${entry.method} ${url.pathname}`];
    const answer = typeof route === "function" ? route(entry) : (route ?? fallback?.(entry));

    if (!answer) return void response.writeHead(404, { "content-type": "application/json" }).end('{"error":"no such route"}');

    if (answer.raw !== undefined) return void response.writeHead(answer.status ?? 200, { "content-type": "application/x-ndjson" }).end(answer.raw);

    response.writeHead(answer.status ?? 200, { "content-type": "application/json" }).end(JSON.stringify(answer.body));
  });

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));

  const address = server.address();

  if (!address || typeof address !== "object") throw new Error("no port");

  return { close: () => new Promise<void>((done) => server.close(() => done())), seen, url: `http://127.0.0.1:${address.port}` };
}
