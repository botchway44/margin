/** The chat store's installed-models routes (store/src/chatstore/models_routes.py): list them, delete one. Deleting needs the page token. */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { type InstalledModels, parseInstalledModels } from '#lib/utils/models-installed.ts';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);

export async function getInstalledModels(signal?: AbortSignal): Promise<InstalledModels> {
	const response = await storeFetch(`${STORE_URL}/api/models`, { signal });

	if (!response.ok) throw await storeFailure(response);

	const parsed = parseInstalledModels(await response.json().catch(() => null));

	if (!parsed) throw new Error('The chat store answered in a way this page could not read.');

	return parsed;
}

/** Deletes one installed model; the store refuses the one in use with a sentence. Answers the bytes it gave back. */
export async function deleteInstalledModel(id: string, signal?: AbortSignal, retried = false): Promise<number> {
	const response = await storeFetch(`${STORE_URL}/api/models/delete`, {
		body: JSON.stringify({ id }),
		headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get(signal) },
		method: 'POST',
		signal
	});

	if (response.status === 403 && !retried) {
		uiToken.reset(); // the store may have been restarted: one fresh token, one more try

		return deleteInstalledModel(id, signal, true);
	}

	if (!response.ok) throw await storeFailure(response);

	const data: object | null = await response.json().catch(() => null);

	return data !== null && 'freedBytes' in data && typeof data.freedBytes === 'number' ? data.freedBytes : 0;
}
