/**
 * ONE place that turns anything the chat store can say into words a person can use. Every service that talks to the
 * store throws a StoreError built here, and every screen shows `describeError(error)` (or `reportStoreError`), never the
 * raw reply: no "bad request: 'id'", no JSON, no stack text, no bare status code.
 *
 *  - unknown route (404) or a 400 from a store the app knows is older  ->  "needs the newer background service" + Restart
 *  - the store does not answer                                          ->  "Can't reach the chat store." + Retry
 *  - a 5xx, or a 4xx that is only a key name                            ->  one plain sentence; the raw text is `details`
 *    and is only ever shown through a Copy details button (no inline expanding).
 */
import { explainStoreError, NEWER_SERVICE_TEXT } from './store-stale';
import { FAILING_REASON, isModelFailure } from '#lib/utils/model-health.ts';
import { toast } from 'svelte-sonner';

export const OFFLINE_TEXT = "Can't reach the chat store. Check that Margin's background service is running, then retry.";
export const SERVER_TEXT = 'The chat store ran into a problem. Copy the details if you need to report it.';
export const REQUEST_TEXT = 'The chat store could not use that request. Copy the details if you need to report it.';

export const GENERIC_TEXT = 'Something went wrong. Copy the details if you need to report it.';

export type StoreErrorKind = 'newer' | 'offline' | 'server' | 'request' | 'said';

export class StoreError extends Error {
	/** The raw reply, for the Copy details button only. */
	readonly details: string;
	readonly kind: StoreErrorKind;
	readonly status: number;

	constructor(status: number, details: string, kind?: StoreErrorKind, message?: string) {
		const friendly = kind === 'offline' ? { kind, message: message ?? OFFLINE_TEXT } : message === undefined ? friendlyStoreMessage(status, details) : { kind: kind ?? 'said', message };

		super(friendly.message);
		this.name = 'StoreError';
		this.status = status;
		this.details = details;
		this.kind = kind ?? friendly.kind;
	}
}

/** The error text out of a store reply: the body may be {"error": "..."} JSON or plain text. */
export function rawStoreText(body: string): string {
	try {
		const parsed: unknown = JSON.parse(body);

		if (typeof parsed === 'object' && parsed !== null && 'error' in parsed && typeof parsed.error === 'string') return parsed.error;
	} catch {
		// plain text
	}

	return body;
}

/** A sentence a person can read: has spaces, is not a key name, JSON or a stack. */
function readable(text: string): boolean {
	const t = text.trim();

	return t.length > 8 && t.length < 200 && /\s/.test(t) && !/^bad request/i.test(t) && !/[{}]|traceback|\n\s+at |Error:/i.test(t);
}

export function friendlyStoreMessage(status: number, body: string): { message: string; kind: StoreErrorKind } {
	const raw = rawStoreText(body).trim();
	const explained = explainStoreError(status, raw);

	if (explained === NEWER_SERVICE_TEXT) return { kind: 'newer', message: NEWER_SERVICE_TEXT };

	if (readable(raw)) return { kind: 'said', message: raw }; // the store wrote a sentence for people (e.g. "Docker is not running...")

	if (status >= 500) return { kind: 'server', message: SERVER_TEXT };

	return { kind: 'request', message: REQUEST_TEXT };
}

/** The error to throw for a non-ok reply; reads the body once. */
export async function storeFailure(response: Response): Promise<StoreError> {
	const body = await response.text().catch(() => '');
	const said = rawStoreText(body);

	return new StoreError(response.status, said || `status ${response.status}`);
}

/** The error for a request that never got an answer. */
export function offlineFailure(cause: unknown): StoreError {
	return new StoreError(0, cause instanceof Error ? cause.message : String(cause), 'offline', OFFLINE_TEXT);
}

/** fetch() that only ever throws a StoreError (offline) and never a raw TypeError. */
export async function storeFetch(url: string, init?: RequestInit): Promise<Response> {
	try {
		return await fetch(url, init);
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		throw offlineFailure(error);
	}
}

/** fetch that also throws a StoreError for a non-ok answer. */
export async function storeOk(url: string, init?: RequestInit): Promise<Response> {
	const response = await storeFetch(url, init);

	if (!response.ok) throw await storeFailure(response);

	return response;
}

/** The sentence to show for anything thrown by a store call. */
export function describeError(error: unknown): string {
	if (error instanceof StoreError) return error.message;

	if (error instanceof Error && isModelFailure(error.message)) return FAILING_REASON; // the model is alive but cannot answer: one calm sentence everywhere

	if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) return OFFLINE_TEXT;

	return error instanceof Error && readable(error.message) ? error.message : GENERIC_TEXT;
}

export function detailsOf(error: unknown): string {
	return error instanceof StoreError ? `${error.status ? `${error.status}: ` : ''}${error.details}` : error instanceof Error ? error.message : String(error);
}

/** A failure toast: the plain sentence, plus Retry when the store is down, else Copy details. */
export function reportStoreError(error: unknown, retry?: () => void): void {
	const offline = error instanceof StoreError ? error.kind === 'offline' : describeError(error) === OFFLINE_TEXT;

	if (offline && retry) {
		toast.error(describeError(error), { action: { label: 'Retry', onClick: retry } });

		return;
	}

	toast.error(describeError(error), {
		action: {
			label: 'Copy details',
			onClick: () => {
				void navigator.clipboard.writeText(detailsOf(error)).catch(() => toast.error('Copying did not work.'));
			}
		}
	});
}
