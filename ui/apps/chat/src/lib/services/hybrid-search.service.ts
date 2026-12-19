/** The chat store's routes for search by meaning (store/src/chatstore/hybrid_indexer.py, hybrid_manage.py). The POST needs the page token. */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { type HybridStatus, parseHybridStatus } from '#lib/utils/hybrid-search.ts';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

export async function getHybridStatus(signal?: AbortSignal): Promise<HybridStatus | null> {
	const response = await storeFetch(`${STORE_URL}/api/search/hybrid/status`, { signal });

	if (!response.ok) throw await storeFailure(response);

	const body: object | null = await response.json().catch(() => null);

	return parseHybridStatus(typeof body === 'object' ? body : null);
}

/** "Remove the meaning index". The store refuses with a sentence while the setting is on or a download runs: the caller shows it. */
export async function removeMeaningIndex(signal?: AbortSignal, retried = false): Promise<void> {
	const response = await storeFetch(`${STORE_URL}/api/search/hybrid/remove`, {
		body: '{}',
		headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get(signal) },
		method: 'POST',
		signal
	});

	if (response.status === 403 && !retried) {
		uiToken.reset();

		return removeMeaningIndex(signal, true);
	}

	if (!response.ok) throw await storeFailure(response);
}
