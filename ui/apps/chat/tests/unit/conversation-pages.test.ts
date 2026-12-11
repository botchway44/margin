// C-108: the sidebar's first page also reads every pinned chat and every chat in a group. More than one store page of either
// (200) used to be cut off silently; the loader now follows each section's own cursor until it is whole.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const pages = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('#lib/services/database.service.ts', () => ({
	DatabaseService: { getConversationsPage: pages.get }
}));
vi.mock('../../src/lib/services/database.service', () => ({
	DatabaseService: { getConversationsPage: pages.get }
}));

import { loadConversationPage } from '#lib/services/conversation-pages.ts';

interface Options {
	cursor?: string | null;
	limit?: number;
	only?: 'pinned' | 'grouped';
}

const chat = (id: string, lastModified: number) =>
	({ id, lastModified, name: id }) as DatabaseConversation;

/** A fake store holding `count` chats for one section, 200 to a page, newest first. */
function section(prefix: string, count: number) {
	const all = Array.from({ length: count }, (_, i) => chat(`${prefix}${i}`, 1000 - i));

	return (options: Options) => {
		const from = options.cursor ? Number(options.cursor) : 0;
		const size = Math.min(options.limit ?? 50, 200);
		const next = from + size;

		return {
			hasMore: next < count,
			items: all.slice(from, next),
			nextCursor: next < count ? String(next) : null
		};
	};
}

function serve(pinned: number, grouped: number) {
	const pin = section('p', pinned);
	const group = section('g', grouped);

	pages.get.mockImplementation(async (options: Options) => {
		if (options.only === 'pinned') return pin(options);

		if (options.only === 'grouped') return group(options);

		return { hasMore: true, items: [chat('recent', 2000)], nextCursor: 'recent-next' };
	});
}

beforeEach(() => {
	pages.get.mockReset();
});

describe('the first sidebar page', () => {
	it('holds every pinned and grouped chat even past one page of each', async () => {
		serve(450, 205);

		const page = await loadConversationPage(null);
		const ids = new Set(page.items.map((c) => c.id));

		expect(ids.size).toBe(1 + 450 + 205);
		expect(ids.has('p449')).toBe(true);
		expect(ids.has('g204')).toBe(true);
	});

	it('keeps the recents cursor for Load more, and a chat both pinned and grouped once', async () => {
		serve(3, 0);
		pages.get.mockImplementation(async (options: Options) => {
			if (options.only === 'pinned')
				return { hasMore: false, items: [chat('same', 5)], nextCursor: null };

			if (options.only === 'grouped')
				return { hasMore: false, items: [chat('same', 5)], nextCursor: null };

			return { hasMore: true, items: [chat('recent', 2000)], nextCursor: 'recent-next' };
		});

		const page = await loadConversationPage(null);

		expect(page.nextCursor).toBe('recent-next');
		expect(page.items.map((c) => c.id)).toEqual(['recent', 'same']);
	});

	it('reads a small section in one request, as before', async () => {
		serve(2, 1);
		await loadConversationPage(null);

		expect(pages.get).toHaveBeenCalledTimes(3);
	});

	it('a later page is only the next older chats', async () => {
		serve(450, 205);
		await loadConversationPage('abc');

		expect(pages.get).toHaveBeenCalledTimes(1);
	});
});
