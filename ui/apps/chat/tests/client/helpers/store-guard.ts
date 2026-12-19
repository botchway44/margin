/**
 * Keeps the unit tests away from the person's running store (C-450). A test that does not mock the store would call
 * `POST /api/chatfolder` and read settings on :8124, and a dev Mac running Margin would answer: junk chat folders in
 * the real data. The unit setup resolves the store URL here: unset means a dead port, a live store port stops the run.
 */
export const DEAD_STORE_URL = 'http://127.0.0.1:1';
export const LIVE_STORE_PORTS: readonly number[] = [8123, 8124, 6026, 8888];

/** Port of a URL, or 0 when it has none or is not a URL. */
export function portOf(url: string): number {
	try {
		return Number(new URL(url).port);
	} catch {
		return 0;
	}
}

/** The store URL the tests use: `VITE_STORE_URL` (a test's own store on a free port) or the dead port; throws on a live one. */
export function resolveTestStoreUrl(configured: string | undefined): string {
	if (!configured) return DEAD_STORE_URL;

	if (LIVE_STORE_PORTS.includes(portOf(configured))) {
		throw new Error(
			`VITE_STORE_URL=${configured} is a live store port (${LIVE_STORE_PORTS.join(', ')}): the tests must never reach it. ` +
				`Unset it (the tests then use ${DEAD_STORE_URL}) or start a throwaway store on a free port.`
		);
	}

	return configured;
}
