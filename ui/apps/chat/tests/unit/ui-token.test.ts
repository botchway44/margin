import { describe, expect, it, vi } from 'vitest';
import { createUiToken } from '../../src/lib/utils/ui-token';

function reply(status: number, body: object): Response {
	return new Response(JSON.stringify(body), { status });
}

describe('the page token', () => {
	it('is fetched once from the store and kept in memory', async () => {
		const fetchFn = vi.fn(async (_url: string, _init: { signal?: AbortSignal }) => reply(200, { token: 'abc' }));
		const token = createUiToken('http://store', fetchFn);

		expect(await token.get()).toBe('abc');
		expect(await token.get()).toBe('abc');
		expect(fetchFn).toHaveBeenCalledTimes(1);
		expect(fetchFn.mock.calls[0]?.[0]).toBe('http://store/api/ui-token');
	});

	it('is fetched again after reset (the store restarted)', async () => {
		const fetchFn = vi.fn<(url: string, init: { signal?: AbortSignal }) => Promise<Response>>().mockResolvedValueOnce(reply(200, { token: 'one' })).mockResolvedValueOnce(reply(200, { token: 'two' }));
		const token = createUiToken('http://store', fetchFn);

		expect(await token.get()).toBe('one');
		token.reset();
		expect(await token.get()).toBe('two');
	});

	it('is not kept when the store refuses, so the next call tries again', async () => {
		const fetchFn = vi.fn<(url: string, init: { signal?: AbortSignal }) => Promise<Response>>().mockResolvedValueOnce(reply(403, { error: 'no' })).mockResolvedValueOnce(reply(200, { token: 'ok' }));
		const token = createUiToken('http://store', fetchFn);

		await expect(token.get()).rejects.toThrow('would not give');
		expect(await token.get()).toBe('ok');
	});
});
