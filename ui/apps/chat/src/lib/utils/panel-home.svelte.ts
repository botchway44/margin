/** The last look at Home (files and tasks), kept across panels so the Files and Tasks views show at once and refresh quietly; a look that cannot reach the store keeps what is shown. */
import { type HomeSnapshot } from '#lib/services/home.service.ts';
import { lastHome, loadHomeCached } from '#lib/services/home-cache.ts';

export class PanelHome {
	snap = $state<HomeSnapshot | null>(lastHome());

	async load(): Promise<void> {
		const next = await loadHomeCached();

		if (next.store || !this.snap) this.snap = next;
	}

	/** Reads now and every 15 s; the returned function stops it. */
	watch(): () => void {
		void this.load();

		const timer = setInterval(() => void this.load(), 15_000);

		return () => clearInterval(timer);
	}
}

export function age(seconds: number): string {
	const s = Date.now() / 1000 - seconds;

	return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
}
