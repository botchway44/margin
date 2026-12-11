/**
 * The unread count and the newest updates from scheduled jobs. It asks the chat store every 30 seconds and when the
 * window comes back into view, and says so (a toast) when something new arrived. In the desktop app the main process
 * does the native notification and the Dock badge: after reading, `refreshDock` makes it update at once.
 */
import { listUpdates, type UpdateItem } from '#lib/services/updates.service.ts';
import { InfiniteList } from '#lib/utils/infinite-list.svelte.ts';

const EVERY_MS = 30_000;

class UpdatesStore {
	/** Pages of updates, newest first: the page the person is on, and every page they scrolled to. */
	readonly list = new InfiniteList<UpdateItem>(
		async (cursor) => {
			const listing = await listUpdates(cursor);

			if (!cursor) this.unread = listing.unread;

			return { hasMore: listing.hasMore ?? false, items: listing.items, nextCursor: listing.nextCursor ?? null };
		},
		(item) => item.id,
		(item) => item.time
	);
	/** the last ask failed: the chat store is not reachable */
	failed = $state(false);

	get items(): UpdateItem[] {
		return this.list.items;
	}
	/** the first answer has come (the Updates page shows skeletons until then) */
	loaded = $state(false);
	onNew: ((fresh: UpdateItem[]) => void) | undefined;
	unread = $state(0);
	private first = true;
	/** ids already seen in this window, so a toast comes once per update */
	private known = new Set<string>();
	private timer: ReturnType<typeof setInterval> | undefined;

	/**
	 * Asks again. A poll (the default) only refreshes the newest page and keeps the older pages already loaded; after the
	 * person changed something (`reset`), it starts again from the newest page, so a dismissed row is gone for good.
	 */
	async refresh(reset = false): Promise<void> {
		try {
			if (reset || !this.list.loaded) await this.list.loadFirst();
			else await this.list.refreshHead();

			if (this.list.error && !this.list.items.length) throw new Error(this.list.error);

			const fresh = this.list.items.filter((i) => !i.read && !this.known.has(i.id));

			for (const item of this.list.items) this.known.add(item.id);

			// the first look after opening the app counts too: that is "I open it and see what happened"
			if (fresh.length) this.onNew?.(fresh);

			this.first = false;
			this.loaded = true;
			this.failed = false;
		} catch {
			this.failed = true;
		}
	}

	/** Marks rows read or unread in the pages already loaded, so changing one row does not send the person back to page one. */
	setRead(ids: string[] | 'all', read: boolean): void {
		const wanted = new Set(ids === 'all' ? this.list.items.map((i) => i.id) : ids);

		this.list.items = this.list.items.map((item) => (wanted.has(item.id) ? { ...item, read } : item));
	}

	/** Takes rows out of the pages already loaded (dismissed or cleared). */
	drop(ids: string[] | 'all'): void {
		if (ids === 'all') this.list.items = [];
		else this.list.remove(ids);
	}

	refreshDock(): void {
		void window.desktop?.schedule?.run('poll');
	}

	start(): void {
		if (this.timer) return;

		void this.refresh();
		this.timer = setInterval(() => void this.refresh(), EVERY_MS);
		document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void this.refresh());
	}
}

export const updatesStore = new UpdatesStore();
