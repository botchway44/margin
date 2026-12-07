/**
 * The unread count and the newest updates from scheduled jobs. It asks the chat store every 30 seconds and when the
 * window comes back into view, and says so (a toast) when something new arrived. In the desktop app the main process
 * does the native notification and the Dock badge: after reading, `refreshDock` makes it update at once.
 */
import { listUpdates, type UpdateItem } from '#lib/services/updates.service.ts';

const EVERY_MS = 30_000;

class UpdatesStore {
	/** the last ask failed: the chat store is not reachable */
	failed = $state(false);
	items = $state<UpdateItem[]>([]);
	/** the first answer has come (the Updates page shows skeletons until then) */
	loaded = $state(false);
	onNew: ((fresh: UpdateItem[]) => void) | undefined;
	unread = $state(0);
	private first = true;
	/** ids already seen in this window, so a toast comes once per update */
	private known = new Set<string>();
	private timer: ReturnType<typeof setInterval> | undefined;

	async refresh(): Promise<void> {
		try {
			const listing = await listUpdates();
			const fresh = listing.items.filter((i) => !i.read && !this.known.has(i.id));

			for (const item of listing.items) this.known.add(item.id);
			this.items = listing.items;
			this.unread = listing.unread;

			// the first look after opening the app counts too: that is "I open it and see what happened"
			if (fresh.length) this.onNew?.(fresh);

			this.first = false;
			this.loaded = true;
			this.failed = false;
		} catch {
			this.failed = true;
		}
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
