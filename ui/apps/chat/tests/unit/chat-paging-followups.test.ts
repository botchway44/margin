// C-243 (Opus round 2 on #157): a branch switch that is still loading must not put the old branch back over what the person did next, and a sibling
// refresh must not cancel a jump to a message above the window.

import type { PathFetcher, PathPage, PathRequest } from '#lib/services/chat-path.service.ts';
import { ChatPaging } from '#lib/stores/conversations/chat-paging.svelte.ts';
import type { DatabaseMessage } from '#lib/types/database.js';
import { FakeChatDb } from './helpers/fake-chat-db';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = new FakeChatDb();
const gate = vi.hoisted(() => ({ wait: null as Promise<void> | null }));

vi.mock('#lib/services/database.service.ts', () => ({
	DatabaseService: new Proxy(
		{},
		{ get: (_t, name: string) => (db.service as Record<string, unknown>)[name] }
	)
}));
vi.mock('#lib/services/chat-path.service.ts', () => ({
	CHAT_PAGE_SIZE: 50,
	fetchPathPage: async (conv: string, request: object) => {
		if (gate.wait) await gate.wait;

		return db.fetchPage(conv, request as PathRequest);
	}
}));

import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';

function pending(): { release: () => void } {
	let release: () => void = () => {};

	gate.wait = new Promise<void>((resolve) => {
		release = () => {
			gate.wait = null;
			resolve();
		};
	});

	return { release };
}

const extra = (id: string): DatabaseMessage =>
	({
		children: [],
		content: id,
		convId: 'long',
		id,
		parent: 'm0120',
		role: 'user',
		timestamp: 9999,
		type: 'user'
	}) as DatabaseMessage;

beforeEach(async () => {
	db.messages.clear();
	gate.wait = null;
	db.seed(120);
	expect(await conversationsStore.loadConversation('long')).toBe(true);
});

describe('a branch switch still loading (C-243 item 4)', () => {
	it('a message added meanwhile is still there when the old answer comes', async () => {
		const wait = pending();
		const reload = conversationsStore.paging.reload();

		conversationsStore.addMessageToActive(extra('added'));
		wait.release();
		await reload;

		expect(conversationsStore.activeMessages.some((m) => m.id === 'added')).toBe(true);
	});

	it('a message removed meanwhile does not come back', async () => {
		const wait = pending();
		const reload = conversationsStore.paging.reload();
		const index = conversationsStore.findMessageIndex('m0120');

		conversationsStore.removeMessageAtIndex(index);
		wait.release();
		await reload;

		expect(conversationsStore.activeMessages.some((m) => m.id === 'm0120')).toBe(false);
	});

	it('messages cut off meanwhile do not come back', async () => {
		const wait = pending();
		const reload = conversationsStore.paging.reload();
		const before = conversationsStore.activeMessages.length;

		conversationsStore.sliceActiveMessages(before - 5);
		wait.release();
		await reload;

		expect(conversationsStore.activeMessages).toHaveLength(before - 5);
	});

	it('positive control: with nothing done meanwhile the reload still lands', async () => {
		const wait = pending();
		const reload = conversationsStore.paging.reload(true);

		wait.release();
		await reload;

		expect(conversationsStore.activeMessages.length).toBeGreaterThan(0);
	});
});

describe('a sibling refresh while a jump loads (C-243 item 6)', () => {
	const total = 230;
	const path = Array.from({ length: total }, (_, n) => ({
		children: [],
		content: `m${n}`,
		convId: 'c1',
		id: `p${String(n).padStart(4, '0')}`,
		parent: n === 0 ? null : `p${String(n - 1).padStart(4, '0')}`,
		role: 'user',
		timestamp: n,
		type: 'user'
	})) as DatabaseMessage[];
	let held: DatabaseMessage[] = [];
	let hold: Promise<void> | null = null;

	const fetcher: PathFetcher = async (_c, request) => {
		if (request.cursor && request.through && hold) await hold; // only the jump (it has a cursor) waits

		const end = request.cursor ? path.findIndex((m) => m.id === request.cursor) + 1 : path.length;
		let start = Math.max(0, end - (request.limit ?? 50));

		if (request.through)
			start = Math.min(
				start,
				path.findIndex((m) => m.id === request.through)
			);

		return {
			hasMore: start > 0,
			items: path.slice(start, end),
			leaf: path[end - 1].id,
			nextCursor: start > 0 ? path[start - 1].id : null,
			siblings: {},
			system: null
		} satisfies PathPage;
	};

	it('the jump still reaches the message', async () => {
		held = [];

		const paging = new ChatPaging({ get: () => held, set: (next) => (held = next) }, fetcher);

		await paging.open('c1');

		let release: () => void = () => {};

		hold = new Promise<void>((resolve) => (release = resolve));

		const jump = paging.loadThrough('p0010');

		const refreshed = paging.refreshSiblings();

		release();
		hold = null;
		await refreshed;

		expect(await jump).toBe(true);
		expect(held.some((m) => m.id === 'p0010')).toBe(true);
	});
});
