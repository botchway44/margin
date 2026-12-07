/** Runs the web tools (web_fetch, web_search) through the chat store (webtools.py). */
import { STORE_URL } from './remote-db';
import { logEvent } from './runlog';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import { formatWebReply, toWebRequest, type WebToolName } from '#lib/utils/web-tool.ts';

export async function executeWebTool(toolName: WebToolName, args: Record<string, unknown>, conversationId: string | null, signal?: AbortSignal): Promise<ToolExecutionResult> {
	const built = toWebRequest(toolName, args);

	if ('error' in built) return { content: built.error, isError: true };

	try {
		const response = await fetch(`${STORE_URL}${built.path}`, {
			body: JSON.stringify(built.body),
			headers: { 'content-type': 'application/json' },
			method: 'POST',
			signal
		});
		const reply: Record<string, unknown> = await response.json();

		if (!response.ok) return { content: `Web: ${String(reply.error ?? response.status)}`, isError: true };

		logEvent('web.tool', conversationId, { action: toolName });

		return { content: formatWebReply(reply), isError: false };
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		return { content: `Web error: ${error instanceof Error ? error.message : String(error)}`, isError: true };
	}
}
