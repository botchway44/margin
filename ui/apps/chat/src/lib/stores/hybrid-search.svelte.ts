/** Settings, Memory: the store's word on search by meaning, kept fresh while the tab is open, and the click that removes the index. */
import { getHybridStatus, removeMeaningIndex } from '#lib/services/hybrid-search.service.ts';
import { describeError } from '#lib/services/store-error.ts';
import type { HybridStatus } from '#lib/utils/hybrid-search.ts';

const POLL_MS = 2000;

class HybridSearchStore {
	busy = $state(false);
	/** the first answer (or the first failure) has arrived */
	loaded = $state(false);
	problem = $state('');
	status = $state<HybridStatus | null>(null);

	private timer: ReturnType<typeof setInterval> | undefined;
	private users = 0;

	async refresh(): Promise<void> {
		try {
			this.status = await getHybridStatus();
		} catch {
			this.status = null;
		} finally {
			this.loaded = true;
		}
	}

	async remove(): Promise<boolean> {
		this.busy = true;
		this.problem = '';

		try {
			await removeMeaningIndex();
			await this.refresh();

			return true;
		} catch (error) {
			this.problem = describeError(error);

			return false;
		} finally {
			this.busy = false;
		}
	}

	start(): void {
		this.users++;

		if (this.timer !== undefined) return;

		void this.refresh();
		this.timer = setInterval(() => void this.refresh(), POLL_MS);
	}

	stop(): void {
		this.users = Math.max(0, this.users - 1);

		if (this.users === 0 && this.timer !== undefined) {
			clearInterval(this.timer);
			this.timer = undefined;
		}
	}
}

export const hybridSearch = new HybridSearchStore();
