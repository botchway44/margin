// C-107: the export picker with more chats than one page. Everything starts chosen and that includes the pages not loaded yet:
// Export reads the rest once and leaves out only what the person unticked.

import ConversationSelection from '#lib/components/app/misc/ConversationSelection.svelte';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const chat = (id: string) => ({ id, lastModified: 1, name: `chat ${id}` }) as DatabaseConversation;
const LOADED = ['a', 'b', 'c'].map(chat);
const EVERY = ['a', 'b', 'c', 'd', 'e'].map(chat);
const paged = {
	error: null,
	hasMore: true,
	items: LOADED,
	loadingMore: false,
	loadMore: async () => undefined
};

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
		expect(confirmed.mock.calls[0][0].map((c: DatabaseConversation) => c.id)).toEqual([
			'a',
			'c',
			'd',
			'e'
		]);
	});

	it('Export stays available when every loaded row is unticked but the unloaded chats are still chosen', async () => {
		const screen = render(ConversationSelection, {
			conversations: LOADED,
			list: paged,
			loadRest: async () => EVERY,
			mode: 'export',
			onCancel: () => undefined,
			onConfirm: () => undefined,
			onSearch: () => undefined
		});

		for (const name of ['chat a', 'chat b', 'chat c']) await screen.getByText(name).click();

		const button = screen.getByRole('button', { name: 'Export all except 3' });

		await expect.element(button).toBeEnabled();
	});

	it('Export is disabled once the header box is unticked: the unloaded chats are then left out too', async () => {
		const screen = render(ConversationSelection, {
			conversations: LOADED,
			list: paged,
			loadRest: async () => EVERY,
			mode: 'export',
			onCancel: () => undefined,
			onConfirm: () => undefined,
			onSearch: () => undefined
		});

		await screen.getByRole('checkbox').first().click();

		await expect.element(screen.getByRole('button', { name: /^Export/ })).toBeDisabled();
	});

	it('with every chat loaded and every row unticked, Export is disabled', async () => {
		const screen = render(ConversationSelection, {
			conversations: LOADED,
			list: { ...paged, hasMore: false },
			mode: 'export',
			onCancel: () => undefined,
			onConfirm: () => undefined
		});

		for (const name of ['chat a', 'chat b', 'chat c']) await screen.getByText(name).click();

		await expect.element(screen.getByRole('button', { name: /^Export/ })).toBeDisabled();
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

	it('a search whose matches fit one page still exports every chat', async () => {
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

		await screen.getByPlaceholder('Search conversations...').fill('chat a');
		// the store answers with the one match and no more pages
		await screen.rerender({
			conversations: [chat('a')],
			list: { ...paged, hasMore: false, items: [chat('a')] }
		});
		await screen.getByRole('button', { name: /^Export/ }).click();

		await vi.waitFor(() => expect(confirmed).toHaveBeenCalled());

		expect(loadRest).toHaveBeenCalledTimes(1);
		expect(confirmed.mock.calls[0][0].map((c: DatabaseConversation) => c.id)).toEqual([
			'a',
			'b',
			'c',
			'd',
			'e'
		]);
	});

	it('says "All your chats" and "Export all" while the unloaded chats are chosen and nothing is unticked', async () => {
		const screen = render(ConversationSelection, {
			conversations: LOADED,
			list: paged,
			loadRest: async () => EVERY,
			mode: 'export',
			onCancel: () => undefined,
			onConfirm: () => undefined,
			onSearch: () => undefined
		});

		await expect.element(screen.getByText('All your chats')).toBeVisible();
		await expect.element(screen.getByRole('button', { name: 'Export all' })).toBeVisible();
		expect(document.body.textContent).not.toMatch(/\d\+/);
	});

	it('says how many are left out once some are unticked, never "N+"', async () => {
		const screen = render(ConversationSelection, {
			conversations: LOADED,
			list: paged,
			loadRest: async () => EVERY,
			mode: 'export',
			onCancel: () => undefined,
			onConfirm: () => undefined,
			onSearch: () => undefined
		});

		await screen.getByText('chat b').click();

		await expect.element(screen.getByText('All your chats except 1')).toBeVisible();
		await expect.element(screen.getByRole('button', { name: 'Export all except 1' })).toBeVisible();
		expect(document.body.textContent).not.toMatch(/\d\+/);
	});

	it('shows real numbers when the unloaded chats are not chosen', async () => {
		const screen = render(ConversationSelection, {
			conversations: LOADED,
			list: paged,
			loadRest: async () => EVERY,
			mode: 'export',
			onCancel: () => undefined,
			onConfirm: () => undefined,
			onSearch: () => undefined
		});

		// header box: untick everything, then tick one chat
		await screen.getByRole('checkbox').first().click();
		await screen.getByText('chat c').click();

		await expect.element(screen.getByText('1 selected')).toBeVisible();
		await expect.element(screen.getByRole('button', { name: 'Export (1)' })).toBeVisible();
	});

	it('with every chat loaded it shows plain numbers', async () => {
		const screen = render(ConversationSelection, {
			conversations: LOADED,
			list: { ...paged, hasMore: false },
			mode: 'export',
			onCancel: () => undefined,
			onConfirm: () => undefined
		});

		await expect.element(screen.getByText('3 of 3 selected')).toBeVisible();
		await expect.element(screen.getByRole('button', { name: 'Export (3)' })).toBeVisible();
	});
});
