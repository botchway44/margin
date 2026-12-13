/** The connector list, read from the chat store when something needs it (kept in memory only). */
import { listConnectors } from '#lib/services/connectors.service.ts';
import type { ConnectorInfo } from '#lib/utils/connectors.ts';
import { describeError } from '#lib/services/store-error.ts';

class ConnectorsStore {
	list = $state<ConnectorInfo[]>([]);
	loaded = $state(false);
	error = $state('');
	private pending: Promise<void> | null = null;

	/** Reads the list again (each time the Access tab opens, so a newly connected account shows up). */
	refresh(): Promise<void> {
		this.pending ??= listConnectors(AbortSignal.timeout(5000))
			.then((list) => {
				this.list = list;
				this.error = '';
			})
			.catch((error: unknown) => {
				this.error = describeError(error);
			})
			.finally(() => {
				this.loaded = true;
				this.pending = null;
			});

		return this.pending;
	}

	/** True when this connector's tool only PREPARES a change that the person approves in the desktop app window the card under its result opens (the store says so, GET /api/connectors). Reads the list once if it was not read yet; false when it cannot be told. */
	async approvesInResult(connectorId: string, tool: string): Promise<boolean> {
		if (!this.loaded) await this.refresh();

		return this.list.find((c) => c.id === connectorId)?.approvesInResult?.includes(tool) === true;
	}
}

export const connectorsStore = new ConnectorsStore();
