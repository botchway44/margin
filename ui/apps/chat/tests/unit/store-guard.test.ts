import {
	DEAD_STORE_URL,
	LIVE_STORE_PORTS,
	portOf,
	resolveTestStoreUrl
} from '../client/helpers/store-guard.ts';
import { describe, expect, it } from 'vitest';

describe('resolveTestStoreUrl (the unit/client test setup never reaches a live store)', () => {
	it('points an unset VITE_STORE_URL at the dead port', () => {
		expect(resolveTestStoreUrl(undefined)).toBe('http://127.0.0.1:1');
		expect(resolveTestStoreUrl('')).toBe(DEAD_STORE_URL);
	});

	it('refuses the ports of a live store', () => {
		for (const port of [8123, 8124, 6026, 8888]) {
			expect(() => resolveTestStoreUrl(`http://127.0.0.1:${port}`)).toThrow(/live store/);
			expect(() => resolveTestStoreUrl(`http://localhost:${port}/`)).toThrow(/live store/);
		}
	});

	it('keeps a free port, the override for a test that starts its own store', () => {
		expect(resolveTestStoreUrl('http://127.0.0.1:53211')).toBe('http://127.0.0.1:53211');
		expect(resolveTestStoreUrl(DEAD_STORE_URL)).toBe(DEAD_STORE_URL);
	});

	it('the unit setup rejects a request to a live store port before it leaves the process', async () => {
		await expect(fetch('http://127.0.0.1:8124/api/chatfolder', { method: 'POST' })).rejects.toThrow(
			/live store port/
		);
	});

	it('the unit setup leaves the store URL on a dead or free port', () => {
		expect(LIVE_STORE_PORTS).not.toContain(portOf(import.meta.env.VITE_STORE_URL));
	});
});
