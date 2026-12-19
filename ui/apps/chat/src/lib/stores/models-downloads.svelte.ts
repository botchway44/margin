/**
 * The downloads on the Models screen: what the store says about them, kept fresh while the screen is open, and the person's clicks (pause, resume, cancel, try again, get the summary
 * model). The store is the only source. A download that finishes makes the list of models reload, so the new model appears in it without the person leaving the page.
 */
import { type DownloadAction, getCatalogSummary, getDownloads, sendDownload } from '#lib/services/models-downloads.service.ts';
import { describeError } from '#lib/services/store-error.ts';
import { modelsInstalled } from '#lib/stores/models-installed.svelte.ts';
import { type CatalogSummary, type DownloadItem, type DownloadRole, visibleDownloads } from '#lib/utils/models-downloads.ts';

const POLL_MS = 1500;
const ACTIVE = ['queued', 'downloading', 'paused', 'checking'];

class ModelsDownloadsStore {
	items = $state<DownloadItem[]>([]);
	summary = $state<CatalogSummary | null>(null);
	/** the first answer has arrived */
	loaded = $state(false);
	/** the sentence the store gave for the last click that was refused ('' when none) */
	problem = $state('');
	/** which download the refused click was about (a chat-model error is not shown on the Search tab) */
	problemRole = $state<DownloadRole | null>(null);
	/** a click is being sent */
	busy = $state(false);

	private timer: ReturnType<typeof setInterval> | undefined;
	private users = 0;

	/** the downloads this page shows */
	visible = $derived(visibleDownloads(this.items));

	async refresh(): Promise<void> {
		try {
			const before = this.items;
			const next = await getDownloads();

			this.items = next;

			// something that was downloading is done (or gone): the models list and the summary model's state are different now
			const wasActive = before.some((i) => ACTIVE.includes(i.state));
			const stillActive = next.some((i) => ACTIVE.includes(i.state));

			// ...or it finished while nobody was looking (the chooser window, a restart): a finished chat download the list does not have yet
			const unlisted = next.some((i) => i.role === 'chat' && i.state === 'done' && !i.use && !(modelsInstalled.data?.installed.some((m) => m.id === i.id) ?? false));

			if ((wasActive && !stillActive) || unlisted) await Promise.all([modelsInstalled.refresh(), this.refreshSummary()]);
		} catch {
			// the store is busy or restarting: the next look tries again, and what is shown stays
		} finally {
			this.loaded = true;
		}
	}

	async refreshSummary(): Promise<void> {
		try {
			this.summary = await getCatalogSummary();
		} catch {
			// an older store has no such route: the summary row keeps what the list says
		}
	}

	/** Start looking (a page that shows downloads calls this when it opens and `stop` when it closes). */
	start(): void {
		this.users++;

		if (this.timer !== undefined) return;

		void this.refresh();
		void this.refreshSummary();
		this.timer = setInterval(() => void this.refresh(), POLL_MS);
	}

	stop(): void {
		this.users = Math.max(0, this.users - 1);

		if (this.users === 0 && this.timer !== undefined) {
			clearInterval(this.timer);
			this.timer = undefined;
		}
	}

	private async send(action: DownloadAction, body: object, role: DownloadRole): Promise<boolean> {
		this.busy = true;
		this.problem = '';
		this.problemRole = role;

		try {
			await sendDownload(action, body);
			await this.refresh();
			await this.refreshSummary();

			return true;
		} catch (error) {
			this.problem = describeError(error);

			return false;
		} finally {
			this.busy = false;
		}
	}

	pause(role: DownloadRole): Promise<boolean> {
		return this.send('pause', { role }, role);
	}

	resume(role: DownloadRole): Promise<boolean> {
		return this.send('resume', { role }, role);
	}

	/** Stop for good; the half-downloaded file goes too (a file another model uses is kept by the store). */
	cancel(role: DownloadRole): Promise<boolean> {
		return this.send('cancel', { deleteFile: true, role }, role);
	}

	/** Try a failed download again: the store carries on from what it kept. */
	retry(item: DownloadItem): Promise<boolean> {
		if (item.role === 'embedding') return this.send('start-embedding', { id: item.id }, 'embedding');

		return item.role === 'summary' ? this.send('start-summary', { id: item.id }, 'summary') : this.send('start', { id: item.id, use: false }, 'chat');
	}

	/** Settings, Search: fetch the small model that searches by meaning (the store's `embedding` catalog row). */
	getEmbedding(id: string): Promise<boolean> {
		return this.send('start-embedding', { id }, 'embedding');
	}

	getSummary(id: string): Promise<boolean> {
		return this.send('start-summary', { id }, 'summary');
	}
}

export const modelsDownloads = new ModelsDownloadsStore();
