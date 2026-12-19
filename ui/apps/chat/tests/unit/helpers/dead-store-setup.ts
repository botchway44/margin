/** Unit tests: the store URL is a dead port unless a test starts its own store, and a request to a live store port fails loudly (C-450). */
import { LIVE_STORE_PORTS, portOf, resolveTestStoreUrl } from '../../client/helpers/store-guard.ts';
import { vi } from 'vitest';

vi.stubEnv('VITE_STORE_URL', resolveTestStoreUrl(import.meta.env.VITE_STORE_URL));

const realFetch = globalThis.fetch.bind(globalThis);

globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
	const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

	if (LIVE_STORE_PORTS.includes(portOf(url))) {
		return Promise.reject(new Error(`a unit test reached a live store port: ${url}`));
	}

	return realFetch(input, init);
};
