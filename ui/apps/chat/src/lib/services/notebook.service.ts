/** Keeps each chat's notebook up to date (after every answer) and runs the notebook tools (store notebook.py). */
import { STORE_URL } from './remote-db';
import { logEvent } from './runlog';
import type { DatabaseMessage, ToolExecutionResult } from '#lib/types/index.ts';
import { formatNotebookReply, type NotebookToolName, toNotebookMessages, toNotebookRequest } from '#lib/utils/notebook-tool.ts';
import { describeError } from './store-error';
import { readFetch } from './store-read';

/** Send the chat's messages; the store writes down only the ones it does not have yet. Never throws. */
export async function syncNotebook(conv: string, messages: DatabaseMessage[]): Promise<void> {
	try {
		await fetch(`${STORE_URL}/api/notebook/sync`, {
			body: JSON.stringify({ conv, messages: toNotebookMessages(messages).slice(-200) }),
			headers: { 'content-type': 'application/json' },
			method: 'POST'
		});
		// pages without a summary get one from the small model, only while the chat model is idle (the store decides); not waited for
		void fetch(`${STORE_URL}/api/notebook/summarize`, { body: JSON.stringify({ conv }), headers: { 'content-type': 'application/json' }, method: 'POST' }).catch(() => undefined);
	} catch {
		// the next answer sends them again
	}
}

export async function executeNotebookTool(toolName: NotebookToolName, args: Record<string, unknown>, conversationId: string | null, signal?: AbortSignal): Promise<ToolExecutionResult> {
	if (!conversationId) return { content: 'There is no chat to read the notebook of.', isError: true };

	const built = toNotebookRequest(toolName, args, conversationId);

	if ('error' in built) return { content: built.error, isError: true };

	try {
		const response = await readFetch(`${STORE_URL}/api/notebook?${built.query}`, signal);
		const reply: Record<string, unknown> = await response.json();

		if (!response.ok) return { content: `Notebook: ${String(reply.error ?? response.status)}`, isError: true };

		logEvent('notebook.tool', conversationId, { action: toolName });

		return { content: formatNotebookReply(toolName, reply), isError: false };
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		return { content: `Notebook error: ${describeError(error)}`, isError: true };
	}
}
