/** What a scheduled task may be given access to: the chat store's connector list (store/src/chatstore/connectors/). */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import type { ConnectorInfo } from '#lib/utils/connectors.ts';

export async function listConnectors(signal?: AbortSignal): Promise<ConnectorInfo[]> {
	const response = await storeFetch(`${STORE_URL}/api/connectors`, { signal });
	if (!response.ok) throw await storeFailure(response);

	const data: { connectors?: ConnectorInfo[] } = await response.json().catch(() => ({}));

	return data.connectors ?? [];
}
