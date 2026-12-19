/** Keeps the whole text of a tool result the client cut (tool-result-cap.ts), so `output_read` can give the rest back. The store decides if it is private, from the tool's name. */
import { tryParseJson, isRecord } from '../json.js';
import { UI_TOKEN_HEADER } from './output-read.js';
import type { StorePorts } from './types.js';

export const OUTPUT_SAVE_PATH = '/api/outputs/save';

/** The id of the saved text, or null when the store did not keep it (it is down, refused, or did not answer an id): the caller then cuts without a pointer. */
export async function saveOutput(http: StorePorts, text: string, tool: string, signal?: AbortSignal, retried = false): Promise<string | null> {
	try {
		const response = await http.fetch(`${http.storeUrl}${OUTPUT_SAVE_PATH}`, {
			body: JSON.stringify({ text, tool }),
			headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await http.pageToken(signal) },
			method: 'POST',
			signal
		});

		if (response.status === 403 && !retried) {
			http.resetToken(); // the store may have been restarted: one fresh token, one more try

			return saveOutput(http, text, tool, signal, true);
		}

		if (!response.ok) return null;

		const reply = tryParseJson(await response.text());

		return isRecord(reply) && typeof reply.id === 'string' && reply.id ? reply.id : null;
	} catch (error) {
		if (error instanceof Error && error.name === 'AbortError') throw error;

		return null;
	}
}
