/**
 * Who writes compaction summaries: read and change the choice kept by the chat store
 * (store/src/chatstore/providers.py), so Chrome and the desktop app share it.
 */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';

export interface SummarizerProvider {
	id: string;
	label: string;
	available: boolean;
	leavesMachine: boolean;
	models: string[];
	choosesModel: boolean;
	note: string;
	/** How much conversation one summary request may carry (tokens), null: the chat model's window. */
	inputTokens: number | null;
}

export interface SummarizerState {
	provider: string;
	model: string;
	allowExternal: boolean;
	providers: SummarizerProvider[];
}

export async function getSummarizer(): Promise<SummarizerState> {
	const response = await storeFetch(`${STORE_URL}/api/summarizer`);

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as SummarizerState;
}

export async function chooseSummarizer(
	provider: string,
	model: string,
	allowExternal: boolean
): Promise<SummarizerState> {
	const response = await storeFetch(`${STORE_URL}/api/summarizer`, {
		body: JSON.stringify({ allowExternal, model, provider }),
		headers: { 'content-type': 'application/json' },
		method: 'POST'
	});

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as SummarizerState;
}

/** Asks the chosen provider to summarize a made-up two-line chat: nothing of the user's is sent. */
export async function testSummarizer(): Promise<{ summary: string; model: string }> {
	const response = await storeFetch(`${STORE_URL}/api/summarize`, {
		body: JSON.stringify({
			messages: [
				{ content: 'My favourite colour is green and my cat is called Pixel.', role: 'user' },
				{ content: 'Nice, I will remember green and Pixel.', role: 'assistant' }
			],
			prompt: 'Summarize this conversation in one short sentence.'
		}),
		headers: { 'content-type': 'application/json' },
		method: 'POST'
	});

	if (!response.ok) throw await storeFailure(response);

	return (await response.json()) as { summary: string; model: string };
}
