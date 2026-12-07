/**
 * What the package keeps in localStorage. Every access is allowed to fail, for there may be no
 * storage (outside a browser, or blocked), and the value then lives for this session only.
 */

/** Where the package keeps its keys: the browser's localStorage unless the app gives its own (setStorageBackend). */
export interface StorageBackend {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

let backend: StorageBackend | null = null;

/** Keep the package's keys in the app's own store (e.g. a settings file) instead of the browser. */
export function setStorageBackend(store: StorageBackend): void {
	backend = store;
}

function storage(): StorageBackend {
	return backend ?? localStorage;
}

export function readStorage(key: string): string | null {
	try {
		return storage().getItem(key);
	} catch {
		// no storage, e.g. outside a browser
		return null;
	}
}

export function writeStorage(key: string, value: string | null): void {
	try {
		if (value === null) storage().removeItem(key);
		else storage().setItem(key, value);
	} catch {
		// storage full or blocked
	}
}

/** The JSON a key holds, or `null` when there is none or it is not JSON. */
export function readJsonStorage(key: string): unknown {
	try {
		return JSON.parse(readStorage(key) ?? 'null');
	} catch {
		// not what the package wrote
		return null;
	}
}

export function writeJsonStorage(key: string, value: unknown): void {
	writeStorage(key, JSON.stringify(value));
}
