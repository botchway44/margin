/**
 * Asks the chat store to write a compaction summary with its small summary model.
 *
 * The main model thinks before it writes, so a 1,500-token summary can be all thinking and no text.
 * A small model without a thinking step writes it faster and leaves the main model free. See
 * store/src/chatstore/summarize.py. If the store has no summary model, this throws and the caller
 * falls back to the chat model.
 */
import { STORE_URL } from './remote-db';
import { StoreError, storeFetch } from './store-error';

/** The store refused or failed. `fallback` is true only when no summary model is set up at all. */
export class SummaryError extends StoreError {
	fallback: boolean;

	constructor(message: string, status: number, fallback: boolean) {
		super(status, message);
		this.name = 'SummaryError';
		this.fallback = fallback;
	}
}

export interface StoreSummary {
	summary: string;
	model: string;
}

export async function summarizeViaStore(
	messages: unknown[],
	prompt: string,
	signal?: AbortSignal
): Promise<StoreSummary> {
	const response = await storeFetch(`${STORE_URL}/api/summarize`, {
		body: JSON.stringify({ messages, prompt }),
		headers: { 'content-type': 'application/json' },
		method: 'POST',
		signal
	});

	if (!response.ok) {
		const detail = (await response.json().catch(() => ({}))) as {
			error?: string;
			fallback?: boolean;
		};

		throw new SummaryError(
			detail.error ?? `chat store said ${response.status}`,
			response.status,
			detail.fallback === true
		);
	}

	const body = (await response.json()) as Partial<StoreSummary>;

	if (typeof body.summary !== 'string' || !body.summary.trim()) {
		throw new Error('the summary model returned nothing');
	}

	return { model: body.model ?? 'summary', summary: body.summary };
}
