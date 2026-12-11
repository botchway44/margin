// C-107: the export picker with more chats than one page. Everything starts chosen and that includes the pages not loaded yet:
// Export reads the rest once and leaves out only what the person unticked.

import ConversationSelection from '#lib/components/app/misc/ConversationSelection.svelte';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const chat = (id: string) => ({ id, lastModified: 1, name: `chat ${id}` }) as DatabaseConversation;
const LOADED = ['a', 'b', 'c'].map(chat);
const EVERY = ['a', 'b', 'c', 'd', 'e'].map(chat);

const paged = { error: null, hasMore: true, items: LOADED, loadMore: async () => undefined, loadingMore: false };

describe('ConversationSelection with a paged list', () => {
	it('Export chooses the chats not loaded yet too, minus the ones unticked', async () => {
		const confirmed = vi.fn();
		const loadRest = vi.fn(async () => EVERY);
		const screen = render(ConversationSelection, {
			conversations: LOADED,
			list: paged,
			loadRest,
			mode: 'export',
			onCancel: () => undefined,
			onConfirm: confirmed,
			onSearch: () => undefined
		});

		await screen.getByText('chat b').click();
		await screen.getByRole('button', { name: /^Export/ }).click();

		await vi.waitFor(() => expect(confirmed).toHaveBeenCalled());

		expect(loadRest).toHaveBeenCalledTimes(1);
		expect(confirmed.mock.calls[0][0].map((c: DatabaseConversation) => c.id)).toEqual(['a', 'c', 'd', 'e']);
	});

	it('with every chat loaded it reads nothing more', async () => {
		const confirmed = vi.fn();
		const loadRest = vi.fn(async () => EVERY);
		const screen = render(ConversationSelection, {
			conversations: LOADED,
			list: { ...paged, hasMore: false },
			loadRest,
			mode: 'export',
			onCancel: () => undefined,
			onConfirm: confirmed
		});

		await screen.getByRole('button', { name: /^Export/ }).click();

		await vi.waitFor(() => expect(confirmed).toHaveBeenCalled());

		expect(loadRest).not.toHaveBeenCalled();
		expect(confirmed.mock.calls[0][0]).toHaveLength(3);
	});
});
