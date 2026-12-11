/**
 * The read channel (C-184). The assistant's read tools send `x-margin-access: read` with every store request; the store
 * then refuses every write on that request (store/src/chatstore/read_channel.py), so a bug that makes a read tool write is
 * refused by the store and not only by a check in this page. The page's own reads and writes never send the mark.
 *
 * A store that is older than this page does not list the header in its CORS answer, so the browser blocks the request
 * before it is sent. That looks like "the store is down", so it is told apart here (the store still answers /health) and
 * shown as the plain "needs the newer background service" sentence.
 */
import { NEWER_SERVICE_TEXT } from './store-stale';
import { offlineFailure, StoreError, storeFailure } from './store-error';

export const ACCESS_HEADER = 'x-margin-access';

/** 'read': the store refuses every write on the request. 'full': the page's normal reads and writes (no mark). */
export type StoreAccess = 'full' | 'read';

/** The extra headers an access level adds: the mark for 'read', nothing for 'full'. */
export function accessHeaders(access: StoreAccess): Record<string, string> {
	return access === 'read' ? { [ACCESS_HEADER]: 'read' } : {};
}

async function storeAnswers(url: string): Promise<boolean> {
	try {
		return (await fetch(`${new URL(url).origin}/health`)).ok;
	} catch {
		return false;
	}
}

/** fetch for the given access level; only ever throws a StoreError (or AbortError). */
export async function sendAs(access: StoreAccess, url: string, init: RequestInit = {}): Promise<Response> {
	const headers = new Headers(init.headers);

	for (const [name, value] of Object.entries(accessHeaders(access))) headers.set(name, value);

	try {
		return await fetch(url, { ...init, headers });
	} catch (error) {
		if (error instanceof DOMException && error.name === 'AbortError') throw error;

		if (access === 'read' && (await storeAnswers(url))) throw new StoreError(0, 'the store does not allow the x-margin-access header', 'newer', NEWER_SERVICE_TEXT);

		throw offlineFailure(error);
	}
}

/** A read the model's tools make: always on the read channel. */
export function readFetch(url: string, signal?: AbortSignal): Promise<Response> {
	return sendAs('read', url, { signal });
}

/** readFetch that also throws a StoreError for a non-ok answer. */
export async function readOk(url: string, signal?: AbortSignal): Promise<Response> {
	const response = await readFetch(url, signal);

	if (!response.ok) throw await storeFailure(response);

	return response;
}
