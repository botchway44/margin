// The file tools run on llama-server, as services/tools.service.ts does: POST /tools {tool, params}, the folder in x-tool-cwd.
import { asString, isRecord, tryParseJson, type JsonObject } from "../json.js";

export interface ToolOutput {
  content: string;
  isError: boolean;
}

export interface ServerTool {
  name: string;
  definition: JsonObject;
}

/** `GET /tools`: what the server offers, each with its OpenAI definition. */
export async function listServerTools(modelUrl: string, fetchImpl: typeof fetch = fetch): Promise<ServerTool[]> {
  const response = await fetchImpl(`${modelUrl.replace(/\/+$/, "")}/tools`);

  if (!response.ok) throw new Error(`llama-server /tools said ${response.status}`);

  const body = tryParseJson(await response.text());

  if (!Array.isArray(body)) throw new Error("llama-server /tools did not answer with a list");

  return body.flatMap((item): ServerTool[] => {
    const definition = isRecord(item) ? item.definition : undefined;
    const fn = isRecord(definition) ? definition.function : undefined;
    const name = isRecord(fn) ? asString(fn.name) : undefined;

    return isRecord(definition) && name ? [{ definition, name }] : [];
  });
}

export async function runServerTool(
  modelUrl: string,
  tool: string,
  params: JsonObject,
  options: { cwd: string | null; conversationId: string; signal?: AbortSignal; fetchImpl?: typeof fetch },
): Promise<ToolOutput> {
  const headers: Record<string, string> = { "content-type": "application/json", "X-Conversation-Id": options.conversationId };

  if (options.cwd) headers["x-tool-cwd"] = options.cwd;

  try {
    const response = await (options.fetchImpl ?? fetch)(`${modelUrl.replace(/\/+$/, "")}/tools`, {
      body: JSON.stringify({ params, tool }),
      headers,
      method: "POST",
      signal: options.signal,
    });
    const text = await response.text();
    const body = tryParseJson(text);

    if (!response.ok) return { content: `Error: llama-server said ${response.status}${text ? `: ${text.slice(0, 300)}` : ""}`, isError: true };

    if (body === null || !isRecord(body)) return { content: text, isError: false };

    if ("error" in body) return { content: asString(body.error) ?? JSON.stringify(body.error), isError: true };

    const plain = body.plain_text_response;

    if (plain !== undefined) return { content: typeof plain === "string" ? plain : JSON.stringify(plain), isError: false };

    return { content: JSON.stringify(body), isError: false };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;

    return { content: `Error: ${(error instanceof Error ? error.message : String(error))}`, isError: true };
  }
}
