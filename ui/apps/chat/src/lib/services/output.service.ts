/** Runs output_read (the rest of a long tool result) through the chat store (digest.py). The text can be private (mail), so the page token goes along. */
import { STORE_URL } from './remote-db';
import { logEvent } from './runlog';
import { describeError } from './store-error';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import { formatOutputReply, toOutputRequest } from '#lib/utils/output-tool.ts';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

export async function executeOutputTool(
	args: Record<string, unknown>,
	conversationId: string | null,
	signal?: AbortSignal,
	retried = false
): Promise<ToolExecutionResult> {
	const built = toOutputRequest(args);

	if ('error' in built) return { content: built.error, isError: true };

	try {
		const response = await fetch(`${STORE_URL}/api/outputs/read`, {
			body: JSON.stringify(built.body),
			headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get(signal) },
			method: 'POST',
			signal
		});

		if (response.status === 403 && !retried) {
			uiToken.reset(); // the store may have been restarted: one fresh token, one more try

			return executeOutputTool(args, conversationId, signal, true);
		}

		const reply: Record<string, unknown> = await response.json();

		if (!response.ok)
			return { content: `output_read: ${String(reply.error ?? response.status)}`, isError: true };

		logEvent('output.tool', conversationId, { action: 'output_read' });

		return { content: formatOutputReply(reply), isError: false };
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		return { content: `output_read error: ${describeError(error)}`, isError: true };
	}
}
