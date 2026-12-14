/**
 * The Models page's data: what is installed on this Mac and which model runs. Kept in memory; the store is the only source (never a file read here).
 * The list page, a model's own page, Home's "found on this Mac" notice and the Systems row read this one object.
 */
import { deleteInstalledModel, getInstalledModels } from '#lib/services/models-installed.service.ts';
import { describeError } from '#lib/services/store-error.ts';
import type { InstalledModels } from '#lib/utils/models-installed.ts';

class ModelsInstalledStore {
	data = $state<InstalledModels | null>(null);
	/** the first answer has arrived (so "no models" is only ever said after it) */
	loaded = $state(false);
	loadError = $state('');
	/** a delete is running: one at a time */
	deleting = $state(false);
	/** the one line after a delete ("Deleted X. Freed 4.2 GB."); the list shows it once */
	note = $state('');

	async refresh(): Promise<void> {
		try {
			this.data = await getInstalledModels();
			this.loadError = '';
		} catch (error) {
			this.loadError = describeError(error);
		} finally {
			this.loaded = true;
		}
	}

	/** Deletes one model and reloads the list. Answers the bytes freed, or the sentence the store gave (never both). */
	async remove(id: string): Promise<{ freedBytes: number } | { problem: string }> {
		this.deleting = true;

		try {
			const freedBytes = await deleteInstalledModel(id);

			await this.refresh();

			return { freedBytes };
		} catch (error) {
			return { problem: describeError(error) };
		} finally {
			this.deleting = false;
		}
	}
}

export const modelsInstalled = new ModelsInstalledStore();
