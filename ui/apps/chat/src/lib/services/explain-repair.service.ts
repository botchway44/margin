/**
 * Asks the chat model for a corrected drawing. One plain request, no tools, no chat history: it carries the words of the
 * explanation so far and the ERROR TEXT only (never the page). The error text is quoted as data.
 */
import { API_CHAT } from '#lib/constants/index.ts';
import { extractExplainBlock } from '#lib/explain/extract.ts';
import { EXPLAIN_INSTRUCTIONS } from '#lib/explain/instructions.ts';
import { contextWords, repairPrompt } from '#lib/explain/repair-prompt.ts';
import { modelsStore } from '#lib/stores/models/index.svelte.ts';
import { getJsonHeaders } from '#lib/utils/api-headers.ts';

const REPLY_TOKENS = 4000;

/** The corrected page, or null when the model did not give one. Never throws. */
export async function askForRepair(context: string, errorText: string, signal?: AbortSignal): Promise<string | null> {
	try {
		const model = modelsStore.selectedModelName ?? modelsStore.singleModelName;
		const response = await fetch(API_CHAT.COMPLETIONS, {
			body: JSON.stringify({
				...(model ? { model } : {}),
				max_tokens: REPLY_TOKENS,
				messages: [
					{ content: EXPLAIN_INSTRUCTIONS, role: 'system' },
					{ content: repairPrompt(contextWords(context), errorText), role: 'user' }
				],
				stream: false,
				temperature: 0.2
			}),
			headers: getJsonHeaders(),
			method: 'POST',
			signal
		});

		if (!response.ok) return null;

		const body: unknown = await response.json();
		const reply = readReply(body);

		return reply === null ? null : extractExplainBlock(reply);
	} catch {
		return null;
	}
}

function readReply(body: unknown): string | null {
	if (typeof body !== 'object' || body === null || !('choices' in body) || !Array.isArray(body.choices)) return null;

	const first: unknown = body.choices[0];

	if (typeof first !== 'object' || first === null || !('message' in first)) return null;

	const message = first.message;

	if (typeof message !== 'object' || message === null || !('content' in message)) return null;

	return typeof message.content === 'string' ? message.content : null;
}
