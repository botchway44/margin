// C-284 (follow-ups of C-243): the splice that removes the system prompt cancels a pending load.

import type { PathRequest } from '#lib/services/chat-path.service.ts';
import { FakeChatDb } from './helpers/fake-chat-db';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = new FakeChatDb();
const gate = vi.hoisted(() => ({ after: null as Promise<void> | null }));

vi.mock('#lib/services/database.service.ts', () => ({
	DatabaseService: new Proxy(
		{},
		{ get: (_t, name: string) => (db.service as Record<string, unknown>)[name] }
	)
}));
vi.mock('#lib/services/chat-path.service.ts', () => ({
	CHAT_PAGE_SIZE: 50,
	fetchPathPage: async (conv: string, request: object) => {
		const page = db.fetchPage(conv, request as PathRequest); // read now, answer later: the answer is old when it lands

		if (gate.after) await gate.after;

		return page;
	}
}));

import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';

beforeEach(async () => {
	db.messages.clear();
	gate.after = null;
	db.seed(120, { system: true });
	expect(await conversationsStore.loadConversation('long')).toBe(true);
});

describe('removing the system prompt from the window supersedes a load still on its way', () => {
	it('an older page that lands after the splice is dropped; the window keeps the spliced result', async () => {
		await chatStore.addSystemPrompt(); // the system prompt is now in the window
		expect(conversationsStore.activeMessages[0].id).toBe('sys');

		const before = conversationsStore.activeMessages.length;
		let release: () => void = () => {};

		gate.after = new Promise<void>((resolve) => {
			release = () => {
				gate.after = null;
				resolve();
			};
		});

		const older = conversationsStore.paging.loadOlder();

		await Promise.resolve();
		await Promise.resolve();
		expect(await chatStore.removeSystemPromptPlaceholder('sys')).toBe(false);
		release();
		await older;

		expect(conversationsStore.activeMessages.some((m) => m.id === 'sys')).toBe(false);
		expect(conversationsStore.activeMessages).toHaveLength(before - 1);
	});
});
