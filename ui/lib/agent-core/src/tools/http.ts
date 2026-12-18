/** llama-server's `POST /tools` and `GET /tools`: the one request every client sends for the file tools, and how its answer is read. */
import { asString, isRecord, tryParseJson, type JsonObject, type JsonValue } from '../json.js';
import type { LlamaPorts, ToolOutput } from './types.js';

export const TOOLS_PATH = '/tools';
export const TOOL_CWD_HEADER = 'x-tool-cwd';
export const CONVERSATION_HEADER = 'X-Conversation-Id';
export const RESP_TYPE_HEADER = 'x-resp-type';

export interface ServerToolRequest {
	tool: string;
	params: object;
	/** Sent as `x-tool-cwd`: the server resolves relative paths against it; the model cannot override it. */
	cwd?: string | null;
	/** Sent as `X-Conversation-Id`: a command it starts can then move to the background as a task of that chat. */
	conversationId?: string | null;
	/** Sent as `x-resp-type`. Only read_file honours it, with `base64` for the raw bytes. */
	respType?: string;
	signal?: AbortSignal;
}

/** The request itself, nothing read yet: the app turns a refusal into its own error, margin-cli into text. */
export function postServerTool(http: LlamaPorts, request: ServerToolRequest): Promise<Response> {
	const headers: Record<string, string> = { ...http.llamaHeaders() };

	if (request.cwd) headers[TOOL_CWD_HEADER] = request.cwd;

	if (request.conversationId) headers[CONVERSATION_HEADER] = request.conversationId;

	if (request.respType) headers[RESP_TYPE_HEADER] = request.respType;

	return http.fetch(http.llamaUrl(TOOLS_PATH), {
		body: JSON.stringify({ params: request.params, tool: request.tool }),
		headers,
		method: 'POST',
		signal: request.signal
	});
}

/** A field of llama-server's answer as text. The app's words are `String(value)`; `json` says an object or a list as JSON (what a model can read), not `[object Object]` or `1,2`. */
function wordsOf(value: JsonValue | undefined, json: boolean): string {
	return json && typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value);
}

/**
 * What llama-server's JSON answer says: `{error}` is an error, `{plain_text_response}` is the text, anything else is passed on as text. The app keeps
 * its own wording (`String(...)`, the default); a headless client passes `{ json: true }` so no object reaches the model as `[object Object]`.
 */
export function toolOutputOf(body: JsonValue, options: { json?: boolean } = {}): ToolOutput {
	const json = options.json === true;

	if (isRecord(body)) {
		if ('error' in body) return { content: wordsOf(body.error, json), isError: true };

		if ('plain_text_response' in body) return { content: wordsOf(body.plain_text_response, json), isError: false };
	}

	return { content: JSON.stringify(body), isError: false };
}

/** One call, read the way margin-cli reads it: a refused request or a lost connection comes back as an error text, never a throw (a stopped call still throws). */
export async function runServerTool(http: LlamaPorts, request: ServerToolRequest): Promise<ToolOutput> {
	try {
		const response = await postServerTool(http, request);
		const text = await response.text();

		if (!response.ok) return { content: `Error: llama-server said ${response.status}${text ? `: ${text.slice(0, 300)}` : ''}`, isError: true };

		const body = tryParseJson(text);

		return body === null ? { content: text, isError: false } : toolOutputOf(body, { json: true });
	} catch (error) {
		if (error instanceof Error && error.name === 'AbortError') throw error;

		return { content: `Error: ${error instanceof Error ? error.message : String(error)}`, isError: true };
	}
}

export interface ServerTool {
	name: string;
	definition: JsonObject;
}

/** `GET /tools`: what the server offers, each with its OpenAI definition. */
export async function listServerTools(http: LlamaPorts): Promise<ServerTool[]> {
	const response = await http.fetch(http.llamaUrl(TOOLS_PATH));

	if (!response.ok) throw new Error(`llama-server /tools said ${response.status}`);

	const body = tryParseJson(await response.text());

	if (!Array.isArray(body)) throw new Error('llama-server /tools did not answer with a list');

	return body.flatMap((item): ServerTool[] => {
		const definition = isRecord(item) ? item.definition : undefined;
		const fn = isRecord(definition) ? definition.function : undefined;
		const name = isRecord(fn) ? asString(fn.name) : undefined;

		return isRecord(definition) && name ? [{ definition, name }] : [];
	});
}
