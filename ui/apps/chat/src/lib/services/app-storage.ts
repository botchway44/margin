/**
 * The app's settings, kept by the chat store in a file (~/.margin/prefs.json), not in the browser.
 *
 * It has the three calls the app used on localStorage (getItem, setItem, removeItem), so every setting keeps its
 * key and its string value. Reads are instant: all settings are loaded once, before any other module runs (the
 * top-level await below holds the app's start until then, a few milliseconds on this machine). Each write sends
 * that one key to the store, in order, so a write never touches keys it did not change.
 *
 * The first time, settings the browser already had are copied into the file (only into an empty file, so nothing
 * real is ever overwritten) and then removed from the browser.
 *
 * If the store cannot be reached at start, the app still opens with its defaults, but changes are not saved
 * (there is nowhere to save them) and the console says so.
 */
import { STORE_URL } from './remote-db';
import { describeError, storeFailure, storeFetch } from './store-error';

const items = new Map<string, string>();

let saving = false;
let queue: Promise<unknown> = Promise.resolve();

/** Writes the store refused or could not be reached for, by key, with why: what Retry sends again. */
const failed = new Map<string, { problem: string; value: string | null }>();

interface PrefsListing {
	items: Record<string, string>;
}

function isListing(value: object): value is PrefsListing {
	return 'items' in value && typeof value.items === 'object' && value.items !== null;
}

async function call(path: string, body?: object): Promise<object | null> {
	const response = await storeFetch(`${STORE_URL}${path}`, {
		body: body ? JSON.stringify(body) : undefined,
		headers: body ? { 'content-type': 'application/json' } : undefined,
		method: body ? 'POST' : 'GET',
		signal: AbortSignal.timeout(3000)
	});

	if (!response.ok) throw await storeFailure(response);

	const data: object | null = await response.json();

	return data;
}

/** Everything the browser kept before settings moved to the file, by key. */
function browserItems(): Record<string, string> {
	const found: Record<string, string> = {};

	if (typeof window === 'undefined' || !window.localStorage) return found;

	for (let i = 0; i < window.localStorage.length; i++) {
		const key = window.localStorage.key(i);
		const value = key === null ? null : window.localStorage.getItem(key);

		if (key !== null && value !== null) found[key] = value;
	}

	return found;
}

async function load(): Promise<void> {
	if (typeof window === 'undefined') return;

	try {
		const listing = await call('/api/prefs');

		if (!listing || !isListing(listing)) return;

		let stored = listing.items;

		const old = browserItems();

		if (Object.keys(stored).length === 0 && Object.keys(old).length > 0) {
			await call('/api/prefs/import', { items: old });

			const again = await call('/api/prefs');

			stored = again && isListing(again) ? again.items : {};

			// moved: the file is now the only copy
			for (const key of Object.keys(old)) if (key in stored) window.localStorage.removeItem(key);
		}

		for (const [key, value] of Object.entries(stored)) if (typeof value === 'string') items.set(key, value);
		saving = true;
	} catch (error) {
		console.warn('Settings could not be loaded from the chat store; changes will not be saved this time.', error);
	}
}

/** Queues one write; the promise says whether the store confirmed it (false: refused, unreachable, or nothing is saved this session). */
function send(key: string, value: string | null): Promise<boolean> {
	if (!saving) return Promise.resolve(false);

	const done = queue
		.then(() => call('/api/prefs', { key, value }))
		.then(() => {
			failed.delete(key);

			return true;
		})
		.catch((error: unknown) => {
			failed.set(key, { problem: describeError(error), value });
			console.error(`Could not save the setting "${key}":`, error);

			return false;
		});

	queue = done;

	return done;
}

export const appStorage = {
	/** One value the browser may still hold from before a key moved to the file (null if none). For a one-time move: read it, keep it with setItem, then retireBrowserCopy. */
	browserCopy(key: string): string | null {
		if (typeof window === 'undefined' || !window.localStorage) return null;

		try {
			return window.localStorage.getItem(key);
		} catch {
			return null;
		}
	},
	getItem(key: string): string | null {
		return items.get(key) ?? null;
	},
	/** Every key held now that starts with `prefix` (for housekeeping over a family of keys). */
	keys(prefix: string): string[] {
		return [...items.keys()].filter((k) => k.startsWith(prefix));
	},
	/** True when changes reach the settings file (false when the store was not reachable at start). */
	get persistent(): boolean {
		return saving;
	},
	removeItem(key: string): void {
		if (!items.has(key)) return;

		items.delete(key);
		void send(key, null);
	},
	/** Tests only: forget everything in memory (the file is not touched). */
	resetForTests(): void {
		items.clear();
	},
	/**
	 * Deletes the browser's copy of a key, but only once the file is the place the value is kept (a store that could not be reached at start
	 * saves nothing, so the browser copy stays as the only one).
	 */
	retireBrowserCopy(key: string): void {
		if (!saving || typeof window === 'undefined' || !window.localStorage) return;

		try {
			window.localStorage.removeItem(key);
		} catch {
			/* no browser storage: nothing to remove */
		}
	},
	/** Sends every write that failed again (a later success of the same key removes it from the list). */
	retryFailed(): void {
		for (const [key, entry] of [...failed]) void send(key, entry.value);
	},
	setItem(key: string, value: string): void {
		const text = String(value);

		if (items.get(key) === text) return;

		items.set(key, text);
		void send(key, text);
	},
	/** Like setItem, but says whether the store confirmed the write (so the caller can then delete another copy). */
	setItemConfirmed(key: string, value: string): Promise<boolean> {
		const text = String(value);

		items.set(key, text);

		return send(key, text);
	},
	/** Resolves once every write so far has reached the file: null when all did, otherwise why one did not. */
	async settled(): Promise<string | null> {
		if (!saving) return 'the chat store is not running, so changes are not kept';

		await queue;

		const first = failed.values().next();

		return first.done ? null : first.value.problem;
	}
};

await load();
