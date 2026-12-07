/** What a scheduled task may be given access to: the chat store's connector list (store/src/chatstore/connectors/). */
import { STORE_URL } from './remote-db';
import type { ConnectorInfo } from '#lib/utils/connectors.ts';

export async function listConnectors(signal?: AbortSignal): Promise<ConnectorInfo[]> {
	const response = await fetch(`${STORE_URL}/api/connectors`, { signal });
	const data: { connectors?: ConnectorInfo[]; error?: string } = await response.json().catch(() => ({}));

	if (!response.ok) throw new Error(data.error ?? `the chat store said ${response.status}`);

	return data.connectors ?? [];
}
