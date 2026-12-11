// C-284 (follow-ups of C-243): the splice that removes the system prompt cancels a pending load.

import type { DatabaseMessage } from '#lib/types/database.js';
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
	await conversationsStore.branchAboveReady();
});

const ids = () => conversationsStore.branchForCounts.map((m) => m.id);
const realBranch = () => db.path().map((m) => m.id);
const heldIds = () => conversationsStore['above'].heldIds;
const windowIds = () => new Set(conversationsStore.activeMessages.map((m) => m.id));

/** What the counts must see: the real branch, every message once, the system prompt once. */
function expectCountsRight() {
	expect(new Set(ids()).size).toBe(ids().length);
	expect(ids().filter((id) => id === 'sys')).toHaveLength(1);
	expect(ids()).toEqual(realBranch());
}

function forkAt(): string {
	let parent = 'm0060';

	for (let n = 1; n <= 70; n++) {
		const id = `a${String(n).padStart(3, '0')}`;

		db.messages.set(id, {
			children: [],
			content: `alt ${n}`,
			convId: 'long',
			id,
			parent,
			role: n % 2 ? 'user' : 'assistant',
			timestamp: 5000 + n,
			toolCalls: '',
			type: 'text'
		} as DatabaseMessage);
		db.messages.get(parent)?.children.push(id);
		parent = id;
	}

	return parent;
}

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

describe('held keeps only what lies above the window (C-284)', () => {
	it('on open: nothing the window holds is held, and the counts are the real branch', () => {
		const inWindow = windowIds();

		expect(heldIds().length).toBeGreaterThan(0);
		expect(heldIds().filter((id) => id !== 'sys' && inWindow.has(id))).toEqual([]);
		expectCountsRight();
	});

	it('after older pages are scrolled in, held still does not overlap the window and the counts are right', async () => {
		await conversationsStore.paging.loadOlder();

		const inWindow = windowIds();

		expect(heldIds().filter((id) => id !== 'sys' && inWindow.has(id))).toEqual([]);
		expectCountsRight();

		while (conversationsStore.paging.hasOlder) await conversationsStore.paging.loadOlder();

		expectCountsRight();
	});

	it('after a branch switch', async () => {
		forkAt();
		await conversationsStore.navigateToSibling('a001');
		await conversationsStore.branchAboveReady();

		const inWindow = windowIds();

		expect(heldIds().filter((id) => inWindow.has(id))).toEqual([]);
		expect(ids()).toEqual(realBranch());
		expect(new Set(ids()).size).toBe(ids().length);
	});

	it('after an edit, a delete and a regenerate (refreshActiveMessages on a changed branch)', async () => {
		const leaf = forkAt();

		await db.service.updateCurrentNode('long', leaf);
		await conversationsStore.refreshActiveMessages();
		await conversationsStore.branchAboveReady();
		expect(ids()).toEqual(realBranch());

		// delete: the newest message goes, the branch ends one earlier
		const newest = db.path().at(-1);

		if (newest) {
			db.messages.delete(newest.id);
			await db.service.updateCurrentNode('long', newest.parent ?? '');
		}

		await conversationsStore.refreshActiveMessages();
		await conversationsStore.branchAboveReady();

		const inWindow = windowIds();

		expect(heldIds().filter((id) => inWindow.has(id))).toEqual([]);
		expect(ids()).toEqual(realBranch());
		expect(new Set(ids()).size).toBe(ids().length);
	});
});
