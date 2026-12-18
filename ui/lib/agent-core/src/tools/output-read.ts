/** output_read: a piece of a long tool result the store saved whole (store/src/chatstore/digest.py). The text can be private (mail), so the page token goes along. */
import { isRecord, tryParseJson } from '../json.js';
import type { JsonObject } from '../json.js';
import { buildOutputToolDefinitions, formatOutputReply, OUTPUT_TOOLS, toOutputRequest } from '../output-tool.js';
import type { StorePorts, ToolContext, ToolExecutor, ToolOutput } from './types.js';

export const OUTPUT_READ_PATH = '/api/outputs/read';
export const UI_TOKEN_HEADER = 'x-margin-ui';

/**
 * `args` is what the app's call site has (an object of unknown fields); the shared request builder reads each field's type itself.
 */
export async function runOutputRead(http: StorePorts, args: Record<string, unknown>, conversationId: string | null, signal?: AbortSignal, retried = false): Promise<ToolOutput> {
	const built = toOutputRequest(args);

	if ('error' in built) return { content: built.error, isError: true };

	try {
		const response = await http.fetch(`${http.storeUrl}${OUTPUT_READ_PATH}`, {
			body: JSON.stringify(built.body),
			headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await http.pageToken(signal) },
			method: 'POST',
			signal
		});

		if (response.status === 403 && !retried) {
			http.resetToken(); // the store may have been restarted: one fresh token, one more try

			return runOutputRead(http, args, conversationId, signal, true);
		}

		const reply = tryParseJson(await response.text());

		if (reply === null) throw new SyntaxError('the chat store did not answer with JSON');

		const fields: JsonObject = isRecord(reply) ? reply : {};

		if (!response.ok) return { content: `output_read: ${String(fields.error ?? response.status)}`, isError: true };

		http.log?.('output.tool', conversationId, { action: 'output_read' });

		return { content: formatOutputReply(fields), isError: false };
	} catch (error) {
		if (error instanceof Error && error.name === 'AbortError') throw error;

		const words = error instanceof Error ? (http.describeError?.(error) ?? error.message) : String(error);

		return { content: `output_read error: ${words}`, isError: true };
	}
}

export function outputReadExecutor(http: StorePorts): ToolExecutor {
	return {
		definition: buildOutputToolDefinitions()[0] ?? null,
		execute: (args: JsonObject, ctx: ToolContext): Promise<ToolOutput> => runOutputRead(http, args, ctx.conversationId, ctx.signal),
		group: 'memory',
		name: OUTPUT_TOOLS[0],
		needsDesktop: false,
		needsPage: false
	};
}
