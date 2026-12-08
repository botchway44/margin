import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseService } from '../../src/lib/services/database.service.ts';

type Row = { id: string; forkedFromConversationId?: string };

/** The chat store, as a fake: the conversations table answers get and query-by-forkedFromConversationId. */
function fakeStore(rows: Row[]) {
	const byId = new Map(rows.map((r) => [r.id, r]));

	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init?: { body?: string }) => {
			const body = init?.body ? JSON.parse(init.body) : {};

			if (String(url).endsWith('/conversations/get')) return Response.json((body.ids as string[]).map((id) => byId.get(id) ?? null));

			if (String(url).endsWith('/conversations/query'))
				return Response.json(rows.filter((r) => r.forkedFromConversationId && (body.value as string[]).includes(r.forkedFromConversationId)));

			return Response.json([]);
		})
	);
}

afterEach(() => vi.unstubAllGlobals());

describe('getForkFamily', () => {
	it('finds the original and every fork at any depth, from any chat of the family, with the original first', async () => {
		fakeStore([{ id: 'a' }, { id: 'b', forkedFromConversationId: 'a' }, { id: 'c', forkedFromConversationId: 'b' }, { id: 'd', forkedFromConversationId: 'a' }, { id: 'other' }]);

		expect(await DatabaseService.getForkFamily('c')).toEqual(['a', 'b', 'd', 'c']);
		expect(await DatabaseService.getForkFamily('a')).toEqual(['a', 'b', 'd', 'c']);
		expect(await DatabaseService.getForkFamily('other')).toEqual(['other']);
	});

	it('does not loop on a broken chain', async () => {
		fakeStore([{ id: 'x', forkedFromConversationId: 'y' }, { id: 'y', forkedFromConversationId: 'x' }]);

		expect((await DatabaseService.getForkFamily('x')).sort()).toEqual(['x', 'y']);
	});
});
