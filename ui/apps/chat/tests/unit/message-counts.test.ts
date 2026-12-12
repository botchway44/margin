// C-107: counts for a page of chats come from ONE store call, not one chat read per chat.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { getMessageCounts } from '#lib/services/message-counts.service.ts';

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('getMessageCounts', () => {
	it('asks once for many chats and returns a map', async () => {
		const calls: { body: string; url: string }[] = [];

		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init: RequestInit) => {
				calls.push({ body: String(init.body), url: String(url) });

				return new Response(JSON.stringify({ counts: { a: 2, b: 0 } }), { status: 200 });
			})
		);

		const counts = await getMessageCounts(['a', 'b']);

		expect(calls).toHaveLength(1);
		expect(calls[0].url).toContain('/api/messages/count-messages');
		expect(JSON.parse(calls[0].body)).toEqual({ ids: ['a', 'b'] });
		expect(counts.get('a')).toBe(2);
		expect(counts.get('b')).toBe(0);
	});

	it('asks for nothing when there are no chats', async () => {
		const fetcher = vi.fn();

		vi.stubGlobal('fetch', fetcher);

		expect((await getMessageCounts([])).size).toBe(0);
		expect(fetcher).not.toHaveBeenCalled();
	});

	it('splits a long list into calls of at most 500 (the store refuses more)', async () => {
		const sizes: number[] = [];

		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init: RequestInit) => {
				sizes.push((JSON.parse(String(init.body)) as { ids: string[] }).ids.length);

				return new Response(JSON.stringify({ counts: {} }), { status: 200 });
			})
		);

		await getMessageCounts(Array.from({ length: 1100 }, (_, i) => `c${i}`));

		expect(sizes).toEqual([500, 500, 100]);
	});
});
