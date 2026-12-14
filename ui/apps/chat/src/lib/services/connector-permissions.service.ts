/** The chat store's connector permissions (store/src/chatstore/connectors/permissions.py): read them, change them. Changing needs the page token. */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';
import { type PermissionSetting, type PermissionsDetail, parseDetail, parseStored, parseToolFull, type StoredPermissions, type ToolFull, type PermissionGroup } from '#lib/utils/connector-permissions.ts';

const uiToken = createUiToken(STORE_URL);
const base = (connectorId: string) => `${STORE_URL}/api/connectors/${encodeURIComponent(connectorId)}`;

/** Every stored setting, without connecting to anything: cheap enough to ask before each tool call. */
export async function getStoredPermissions(signal?: AbortSignal): Promise<StoredPermissions> {
	const response = await storeFetch(`${STORE_URL}/api/connectors/permissions`, { signal });

	if (!response.ok) throw await storeFailure(response);

	return parseStored(await response.json().catch(() => null));
}

/** One connector's tools with the setting in force and the two groups. For an MCP server this connects to it, so it can take a few seconds. */
export async function getPermissions(connectorId: string, signal?: AbortSignal): Promise<PermissionsDetail> {
	const response = await storeFetch(`${base(connectorId)}/permissions`, { signal });

	if (!response.ok) throw await storeFailure(response);

	const detail = parseDetail(await response.json().catch(() => null));

	if (!detail) throw new Error('The chat store answered in a way this page could not read.');

	return detail;
}

export async function getToolFull(connectorId: string, name: string, signal?: AbortSignal): Promise<{ tool: ToolFull; claimed: boolean; label: string }> {
	const response = await storeFetch(`${base(connectorId)}/tools/${encodeURIComponent(name)}`, { signal });

	if (!response.ok) throw await storeFailure(response);

	const full = parseToolFull(await response.json().catch(() => null));

	if (!full) throw new Error('The chat store answered in a way this page could not read.');

	return full;
}

export interface PermissionChange {
	groups?: Partial<Record<PermissionGroup, PermissionSetting>>;
	tools?: Record<string, PermissionSetting>;
	/** the one switch "Always allow everything" (the signed-in browser) */
	everything?: boolean;
	/** start again after a damaged settings file: sent alone, only on the person's click */
	reset?: boolean;
}

/** Saves a change; the store answers with the new state of the connector. */
export async function putPermissions(connectorId: string, change: PermissionChange, signal?: AbortSignal, retried = false): Promise<PermissionsDetail> {
	const response = await storeFetch(`${base(connectorId)}/permissions`, { body: JSON.stringify(change), headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get(signal) }, method: 'PUT', signal });

	if (response.status === 403 && !retried) {
		uiToken.reset(); // the store may have been restarted: one fresh token, one more try

		return putPermissions(connectorId, change, signal, true);
	}

	if (!response.ok) throw await storeFailure(response);

	const detail = parseDetail(await response.json().catch(() => null));

	if (!detail) throw new Error('The chat store answered in a way this page could not read.');

	return detail;
}
