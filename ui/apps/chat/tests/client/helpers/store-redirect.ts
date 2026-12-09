/**
 * Sends every request meant for the chat store (:8124 by default) to the throwaway store of this run, same-origin through
 * `/__store` (see throwaway-store.ts and store-proxy-plugin.ts). It is the FIRST import of vitest-setup-client.ts because
 * some modules ask the store the moment they load (app-storage reads /api/prefs at import): they must never reach the
 * person's live store, and a test's `afterEach` that deletes every chat must never run against it.
 */
const STORE_URL: string = (import.meta.env.VITE_STORE_URL as string | undefined) ?? 'http://127.0.0.1:8124';
const realFetch = globalThis.fetch.bind(globalThis);

globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
	const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

	if (!url.startsWith(STORE_URL)) return realFetch(input, init);

	const path = `/__store${url.slice(STORE_URL.length)}`;

	// a Request carries its method, headers and body: they move to the new address with it
	return realFetch(input instanceof Request ? new Request(path, input) : path, init);
};
