import { ROUTES } from '#lib/constants/index.ts';
import { connectorEntries as store } from '#lib/stores/connector-entries.svelte.ts';
import { uiStore } from '#lib/stores/index.ts';
import { type ConnectorAction, type ConnectorEntry, connectorSlug } from '#lib/utils/connector-entries.ts';
import { goto } from '#lib/utils/navigation.ts';
import { resolve } from '$app/paths';

/** Where a menu has closed: a dialog opened in the same moment as the menu closes leaves the page locked, so the work waits for it. */
export const MENU_CLOSE_MS = 250;

export const afterMenu = (work: () => void): void => void setTimeout(work, MENU_CLOSE_MS);

export const openConnector = (entry: ConnectorEntry): Promise<void> => goto(`${resolve(ROUTES.CONNECTORS)}/${connectorSlug(entry.id)}`);

/** What each status button does. One place, so the list and a connector's own page cannot differ. */
export function performAction(entry: ConnectorEntry, action: ConnectorAction): void {
	if (action === 'Try again') {
		void store.checkHealth(true);

		return;
	}

	if (action === 'Turn on' && entry.serverId) {
		void store.setServerOn(entry.serverId, true);

		return;
	}

	if (action === 'Connect') {
		if (store.configured) return store.startConnect(); // no client file yet: the Google page says how to get one

		void openConnector(entry);

		return;
	}

	if (action === 'Reconnect' || action === 'Set up') {
		if (entry.kind === 'mcp') return uiStore.openMcpServers(); // the server's address and key are edited where they were added

		const row = store.reconnectTarget();

		if (action === 'Reconnect' && row) return store.startConnect(row);
	}

	void openConnector(entry); // Set up for Google and Details: the connector's own page says what to do
}

const connectorBase = (id: string): string => `${resolve(ROUTES.CONNECTORS)}/${connectorSlug(id)}`;

/** The links of a connector's own pages: Overview, Permissions, and one tool's page. Every one is a navigation, so Back always works. */
export const overviewHref = (id: string): string => connectorBase(id);
export const permissionsHref = (id: string): string => `${connectorBase(id)}/permissions`;
export const toolHref = (id: string, tool: string): string => `${connectorBase(id)}/tools/${encodeURIComponent(tool)}`;
