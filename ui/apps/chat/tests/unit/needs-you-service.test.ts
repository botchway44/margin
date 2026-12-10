import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleUpdate, listNeeds } from '#lib/services/updates.service.ts';

const reply = (status: number, body: object) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status });

afterEach(() => vi.unstubAllGlobals());

describe('listNeeds', () => {
	it('asks for the newest N and returns the items and the total', async () => {
		const fetchMock = vi.fn().mockResolvedValue(reply(200, { items: [{ id: 'u1' }], total: 4 }));

		vi.stubGlobal('fetch', fetchMock);
		expect(await listNeeds(3)).toEqual({ items: [{ id: 'u1' }], total: 4 });
		expect(String(fetchMock.mock.calls[0][0])).toContain('/api/updates/needs?limit=3');
	});

	it('is null on an older store that has no such route, so the row hides', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(404, {})));
		expect(await listNeeds()).toBeNull();
	});

	it('is null when the store cannot be reached', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
		expect(await listNeeds()).toBeNull();
	});
});

describe('handleUpdate', () => {
	it('posts how and until to the address of that update with the page token', async () => {
		const fetchMock = vi.fn().mockImplementation((url: string) => Promise.resolve(String(url).endsWith('/api/ui-token') ? reply(200, { token: 'tok' }) : reply(200, { id: 'u1' })));

		vi.stubGlobal('fetch', fetchMock);
		await handleUpdate('u1', 'later', 1234);

		const post = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/api/updates/u1/handle'));

		expect(post).toBeTruthy();
		expect(JSON.parse(post![1].body as string)).toEqual({ how: 'later', until: 1234 });
		expect(post![1].headers['x-margin-ui']).toBe('tok');
	});
});
