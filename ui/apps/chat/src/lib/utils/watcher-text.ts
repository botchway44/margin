import type { WatcherEvent, WatcherInfo } from '#lib/services/watcher.service.ts';

/** How long ago, in plain words ("just now", "2 min ago", "3 h ago", "2 days ago"). `now` is seconds since 1970. */
export function ago(t: number, now: number): string {
	const seconds = Math.max(0, now - t);

	if (seconds < 60) return 'just now';

	if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;

	if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;

	const days = Math.floor(seconds / 86_400);

	return days === 1 ? 'yesterday' : `${days} days ago`;
}

const WORDS: Record<WatcherEvent['reason'], string> = {
	'clean-restart': 'Restarted normally',
	first: 'Started for the first time',
	login: 'Started when you logged in',
	'restarted-after-crash': 'Stopped unexpectedly, then started again by the watcher'
};

export function eventWords(event: WatcherEvent): string {
	return WORDS[event.reason];
}

export type Pill = { text: string; tone: 'attention' | 'quiet' | 'good' | 'bad'; starting?: boolean };

const RECENT_SECONDS = 600;

/** The one pill on the card: Off, On, or "Restarted 2 min ago" for ten minutes after the watcher brought the store back. */
export function watcherPill(info: WatcherInfo | null, now: number): Pill {
	if (!info) return { starting: true, text: 'Checking...', tone: 'quiet' };

	if (!info.supported) return { text: 'Not available', tone: 'quiet' };

	if (!info.installed) return { text: 'Off', tone: 'quiet' };

	const last = info.lastStart;

	if (last && last.reason === 'restarted-after-crash' && now - last.t <= RECENT_SECONDS) return { text: `Restarted ${ago(last.t, now)}`, tone: 'attention' };

	return info.running ? { text: 'On', tone: 'good' } : { starting: true, text: 'On, starting', tone: 'quiet' };
}

export function watcherLine(info: WatcherInfo | null): string {
	if (!info) return 'Starts the store at login and again if it stops';

	if (!info.supported) return 'This needs macOS. Scheduled runs only fire while the store is running.';

	if (!info.installed) return 'Off: scheduled runs only fire while the store is running';

	const n = info.restartCount;

	return `Starts the store at login and again if it stops · ${n === 0 ? 'no restarts' : n === 1 ? '1 restart' : `${n} restarts`} in the last day`;
}

/** What the card says under itself after Turn on / Turn off. `storeStops`: the watcher itself had started this store, so it stopped with the login item. */
export function watcherNote(on: boolean, storeStops: boolean): string {
	if (on) return 'On. Margin now starts the store at login and again if it stops.';

	return storeStops ? 'Off. The store was started by the watcher, so it stopped with it: press Start on Chat store above.' : 'Off. The login item is removed.';
}
