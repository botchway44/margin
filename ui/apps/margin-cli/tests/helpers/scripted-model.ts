// A scripted llama-server for tests: it records every request and answers from a script. `POST /v1/chat/completions` streams the next scripted step
// (text, or tool calls); `GET /tools` lists tools; `POST /tools` runs one (it only records and answers a fixed text).
import { createServer, type IncomingMessage, type Server } from "node:http";
import { isRecord, parseJson, type JsonObject, type JsonValue } from "../../src/json.js";

export interface Step {
  text?: string;
  /** the model name the server reports for this reply (default "scripted"); null: the server names none */
  model?: string | null;
  toolCalls?: { name: string; arguments: JsonObject }[];
}

export interface ScriptedModel {
  url: string;
  port: number;
  /** every chat completion body, in order */
  chats: JsonObject[];
  /** the headers of every chat completion, in order (lower-cased names) */
  chatHeaders: Record<string, string | undefined>[];
  /** every POST /tools: the tool, its params and the x-tool-cwd header */
  toolRuns: { tool: string; params: JsonValue; cwd: string | undefined }[];
  /** replace the script and forget what was recorded */
  script(steps: Step[]): void;
  close(): Promise<void>;
}

const TOOL_NAMES = ["read_file", "grep_search", "file_glob_search", "write_file", "exec_shell_command"];

function definition(name: string): JsonObject {
  return { function: { description: `the ${name} tool`, name, parameters: { properties: { path: { type: "string" } }, type: "object" } }, type: "function" };
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((done) => {
    let text = "";

    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => done(text));
  });
}

export interface ModelOptions {
  /** what `GET /tools` serves, as definitions (default: simple ones for the file tools and a few the CLI must not offer) */
  definitions?: JsonObject[];
  /** what `POST /tools` answers for a tool (default: FILE-CONTENT) */
  toolAnswers?: Record<string, string>;
  /** the window `GET /props` says (default 32768) */
  nCtx?: number | null;
  /** every chat completion waits this long before it answers (a slow model: a test can stop the run while it waits) */
  chatDelayMs?: number;
  /** pass `/tools` on to this llama-server (a real one) instead of answering */
  forwardTools?: string;
}

export async function startScriptedModel(steps: Step[] = [], options: ModelOptions = {}): Promise<ScriptedModel> {
  let queue = [...steps];
  const model: ScriptedModel = {
    chatHeaders: [],
    chats: [],
    close: () => Promise.resolve(),
    port: 0,
    script: (next) => {
      queue = [...next];
      model.chats.length = 0;
      model.chatHeaders.length = 0;
      model.toolRuns.length = 0;
    },
    toolRuns: [],
    url: "",
  };
  const server: Server = createServer(async (request, response) => {
    const path = request.url ?? "";

    if (path === "/props" && options.nCtx === null) return void response.writeHead(404).end();

    if (path === "/props") return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ default_generation_settings: { n_ctx: options.nCtx ?? 32768 } }));

    if (path === "/tools" && options.forwardTools) {
      const sent = request.method === "POST" ? await readBody(request) : undefined;
      const relayed = await fetch(`${options.forwardTools}/tools`, { body: sent, headers: { "content-type": "application/json", ...(request.headers["x-tool-cwd"] ? { "x-tool-cwd": String(request.headers["x-tool-cwd"]) } : {}) }, method: request.method });

      model.toolRuns.push({ cwd: request.headers["x-tool-cwd"]?.toString(), params: sent ? parseJson(sent) : null, tool: sent ? String(((x) => (isRecord(x) ? x.tool : ""))(parseJson(sent))) : "list" });

      return void response.writeHead(relayed.status, { "content-type": "application/json" }).end(await relayed.text());
    }

    if (request.method === "GET" && path === "/tools") return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify((options.definitions ?? TOOL_NAMES.map(definition)).map((d) => ({ definition: d }))));

    const parsed = parseJson((await readBody(request)) || "{}");
    const body = isRecord(parsed) ? parsed : {};

    if (request.method === "POST" && path === "/tools") {
      model.toolRuns.push({ cwd: request.headers["x-tool-cwd"]?.toString(), params: body.params ?? null, tool: String(body.tool) });

      return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ plain_text_response: options.toolAnswers?.[String(body.tool)] ?? "FILE-CONTENT" }));
    }

    if (request.method === "POST" && path === "/v1/chat/completions") {
      model.chats.push(body);
      model.chatHeaders.push({ "content-type": request.headers["content-type"], "x-conversation-id": request.headers["x-conversation-id"]?.toString() });

      if (options.chatDelayMs) await new Promise<void>((done) => setTimeout(done, options.chatDelayMs));

      const step = queue.shift() ?? { text: "(the script ran out)" };
      const timings = { cache_n: 0, predicted_ms: 5, predicted_n: 5, prompt_ms: 5, prompt_n: 10 };

      if (body.stream === false) return void response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: step.text ?? "" } }], model: "scripted" }));

      response.writeHead(200, { "content-type": "text/event-stream" });

      const send = (delta: JsonObject, extra: JsonObject = {}) => response.write(`data: ${JSON.stringify({ choices: [{ delta, index: 0 }], id: "cmpl-1", ...(step.model === null ? {} : { model: step.model ?? "scripted" }), ...extra })}\n\n`);

      if (step.text) send({ content: step.text });

      (step.toolCalls ?? []).forEach((call, index) => send({ tool_calls: [{ function: { arguments: JSON.stringify(call.arguments), name: call.name }, id: `call_${index + 1}`, index, type: "function" }] }));
      response.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: step.toolCalls?.length ? "tool_calls" : "stop", index: 0 }], id: "cmpl-1", timings, usage: { completion_tokens: 5, prompt_tokens: 10 } })}\n\n`);
      response.write("data: [DONE]\n\n");

      return void response.end();
    }

    response.writeHead(404).end();
  });

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));

  const address = server.address();

  if (!address || typeof address !== "object") throw new Error("no port");

  model.port = address.port;
  model.url = `http://127.0.0.1:${address.port}`;
  model.close = () => new Promise<void>((done) => server.close(() => done()));

  return model;
}
