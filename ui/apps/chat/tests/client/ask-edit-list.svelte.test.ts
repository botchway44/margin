// Review of #662: the edit box is a ChatForm too. With cards waiting, the card list must show ONCE (above the main box), not again inside an edit box.
import ChatFormTestWrapper from './components/ChatFormTestWrapper.svelte';
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/index.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';

const card = (id: string) => ({
	at: { lines: [1, 1] as [number, number] },
	comment: '',
	id,
	kind: 'words' as const,
	quote: `words ${id}`,
	source: { from: 'file' as const, label: 'a file in Margin', title: 'plan.md', where: 'plan.md' }
});

beforeEach(() => {
	askStore.reset();
	askStore.add(NEW_CHAT_DRAFT_KEY, card('a'));
	askStore.add(NEW_CHAT_DRAFT_KEY, card('b'));
});
afterEach(() => askStore.reset());

describe('the card list with an edit box open', () => {
	it('shows once when the main box and an edit box (no card list) are on the page', async () => {
		const main = render(ChatFormTestWrapper, {});
		const edit = render(ChatFormTestWrapper, { showAskList: false });

		await tick();

		const lists = document.querySelectorAll('[data-testid="ask-list"]');

		expect(lists).toHaveLength(1);
		expect(main.container.querySelectorAll('[data-testid="ask-list"]')).toHaveLength(1);
		expect(edit.container.querySelectorAll('[data-testid="ask-list"]')).toHaveLength(0);
	});

	it('an edit box does not count the waiting cards as something to send', async () => {
		const edit = render(ChatFormTestWrapper, { showAskList: false });

		await tick();

		const send = edit.container.querySelector<HTMLButtonElement>('[data-testid="chat-form-submit"], button[type="submit"]');

		expect(send?.disabled ?? true).toBe(true);
	});
});
