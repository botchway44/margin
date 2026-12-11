// C-107: the export picker lists chats a page at a time and counts each page's messages in ONE store call (it used to read every chat's messages).

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ counts: vi.fn(), page: vi.fn(), reads: vi.fn() }));

vi.mock('#lib/services/database.service.ts', () => ({
	DatabaseService: { getConversationMessages: mocks.reads, getConversationsPage: mocks.page }
}));
vi.mock('#lib/services/message-counts.service.ts', () => ({ getMessageCounts: mocks.counts }));

import { createExportPicker } from '#lib/hooks/export-picker.svelte.ts';

const chat = (id: string, lastModified: number) => ({ id, lastModified, name: id }) as DatabaseConversation;

beforeEach(() => {
	mocks.counts.mockReset();
	mocks.page.mockReset();
	mocks.reads.mockReset();
	mocks.counts.mockImplementation(async (ids: string[]) => new Map(ids.map((id) => [id, 7])));
});

describe('the export picker list', () => {
	it('asks for 50 chats and one count call for them, and reads no chat messages', async () => {
		mocks.page.mockResolvedValue({ hasMore: true, items: [chat('a', 2), chat('b', 1)], nextCursor: 'next' });

		const picker = createExportPicker();

		await picker.open();

		expect(mocks.page).toHaveBeenCalledTimes(1);
		expect(mocks.page.mock.calls[0][0]).toMatchObject({ cursor: null, limit: 50, scope: 'name' });
		expect(mocks.counts).toHaveBeenCalledTimes(1);
		expect(mocks.counts).toHaveBeenCalledWith(['a', 'b']);
		expect(mocks.reads).not.toHaveBeenCalled();
		expect(picker.counts.get('a')).toBe(7);
		expect(picker.list.hasMore).toBe(true);
	});

	it('the next page adds its own counts and keeps the first page counts', async () => {
		mocks.page
			.mockResolvedValueOnce({ hasMore: true, items: [chat('a', 2)], nextCursor: 'next' })
			.mockResolvedValueOnce({ hasMore: false, items: [chat('b', 1)], nextCursor: null });

		const picker = createExportPicker();

		await picker.open();
		await picker.list.loadMore();

		expect(mocks.page.mock.calls[1][0]).toMatchObject({ cursor: 'next' });
		expect(mocks.counts).toHaveBeenLastCalledWith(['b']);
		expect([...picker.counts.keys()].sort()).toEqual(['a', 'b']);
		expect(picker.list.items.map((c) => c.id)).toEqual(['a', 'b']);
	});

	it('a count that cannot be read does not stop the list', async () => {
		mocks.page.mockResolvedValue({ hasMore: false, items: [chat('a', 2)], nextCursor: null });
		mocks.counts.mockRejectedValue(new Error('down'));

		const picker = createExportPicker();

		await picker.open();

		expect(picker.list.items).toHaveLength(1);
		expect(picker.list.error).toBeNull();
		expect(picker.counts.get('a')).toBeUndefined();
	});

	it('a search asks the store for names from the top; opening again clears it', async () => {
		mocks.page.mockResolvedValue({ hasMore: false, items: [], nextCursor: null });

		const picker = createExportPicker();

		await picker.open();
		picker.find('  trip ');
		await vi.waitFor(() => expect(mocks.page).toHaveBeenCalledTimes(2));

		expect(mocks.page.mock.calls[1][0]).toMatchObject({ cursor: null, q: 'trip', scope: 'name' });

		await picker.open();

		expect(mocks.page.mock.calls[2][0].q).toBeUndefined();
	});
});
