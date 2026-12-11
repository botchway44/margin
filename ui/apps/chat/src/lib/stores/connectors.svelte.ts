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
}

export const connectorsStore = new ConnectorsStore();
