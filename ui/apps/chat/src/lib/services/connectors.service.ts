/** What a scheduled task may be given access to: the chat store's connector list (store/src/chatstore/connectors/). */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import type { ConnectorHealth, ToolRow } from '#lib/utils/connector-entries.ts';
import { parseHealth, parseSources, parseTools, type SourceInfo } from '#lib/utils/connector-parse.ts';
import type { ConnectorInfo } from '#lib/utils/connectors.ts';

export async function listConnectors(signal?: AbortSignal): Promise<ConnectorInfo[]> {
	const response = await storeFetch(`${STORE_URL}/api/connectors`, { signal });

	if (!response.ok) throw await storeFailure(response);

	const data: { connectors?: ConnectorInfo[] } = await response.json().catch(() => ({}));

	return data.connectors ?? [];
}

/** The status of every Google account and MCP server (one shared check in the store, kept 60 s). `fresh` asks again now (Try again). */
export async function getConnectorHealth(fresh = false, signal?: AbortSignal): Promise<ConnectorHealth[]> {
	const response = await storeFetch(`${STORE_URL}/api/connectors/health${fresh ? '?fresh=1' : ''}`, { signal });

	if (!response.ok) throw await storeFailure(response);

	const data: { health?: unknown } = await response.json().catch(() => ({}));

	return parseHealth(data.health);
}

export async function getToolSource(sourceId: string, signal?: AbortSignal): Promise<SourceInfo | null> {
	const response = await storeFetch(`${STORE_URL}/api/tool-sources`, { signal });

	if (!response.ok) throw await storeFailure(response);

	const data: { sources?: unknown } = await response.json().catch(() => ({}));

	return parseSources(data.sources).find((s) => s.id === sourceId) ?? null;
}

export interface SourceTools {
	ok: boolean;
	reason: string;
	skipped: string[];
	tools: ToolRow[];
}

/** The tools of one source. For an MCP server this connects to it, so it can take a few seconds. */
export async function getSourceTools(sourceId: string, signal?: AbortSignal): Promise<SourceTools> {
	const response = await storeFetch(`${STORE_URL}/api/tool-sources/${encodeURIComponent(sourceId)}/tools`, { signal });

	if (!response.ok) throw await storeFailure(response);

	const data: { ok?: unknown; reason?: unknown; skipped?: unknown; tools?: unknown } = await response.json().catch(() => ({}));

	return { ok: data.ok === true, reason: typeof data.reason === 'string' ? data.reason : '', skipped: Array.isArray(data.skipped) ? data.skipped.filter((s) => typeof s === 'string') : [], tools: parseTools(data.tools) };
}
