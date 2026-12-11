// C-243 review of #515: the system prompt counted once, and the re-reads of the part above the window that nothing else covered.

import type { PathFetcher, PathPage, PathRequest } from '#lib/services/chat-path.service.ts';
import { ChatPaging } from '#lib/stores/conversations/chat-paging.svelte.ts';
import { BranchAbove } from '#lib/stores/conversations/branch-above.svelte.ts';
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
import { contextPanel } from '#lib/stores/context-panel.svelte.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';
import { tokenCounter } from '#lib/services/token-count.ts';

const ids = () => conversationsStore.branchForCounts.map((m) => m.id);
const realBranch = () => db.path().map((m) => m.id);

/** A second branch of 70 messages that forks from m0060 and becomes the chat's current one. */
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

beforeEach(async () => {
	db.messages.clear();
	db.seed(120, { system: true });
	expect(await conversationsStore.loadConversation('long')).toBe(true);
	await conversationsStore.branchAboveReady();
});

describe('the system prompt is counted once', () => {
	it('with every older page loaded, ids are unique, sys appears once, and the counts equal the real branch', async () => {
		while (conversationsStore.paging.hasOlder) await conversationsStore.paging.loadOlder();

		expect(conversationsStore.activeMessages.some((m) => m.id === 'sys')).toBe(true);
		expect(new Set(ids()).size).toBe(ids().length);
		expect(ids().filter((id) => id === 'sys')).toHaveLength(1);
		expect(ids()).toEqual(realBranch());
	});
});

describe('the part above the window is read again when the branch changes', () => {
	it('after a switch to a sibling branch (navigateToSibling)', async () => {
		forkAt();
		await conversationsStore.navigateToSibling('a001');
		await conversationsStore.branchAboveReady();

		expect(conversationsStore.activeMessages[0].id.startsWith('a')).toBe(true);
		expect(ids()).toEqual(realBranch());
	});

	it('after refreshActiveMessages (edit, delete, regenerate)', async () => {
		const leaf = forkAt();

		await db.service.updateCurrentNode('long', leaf);
		await conversationsStore.refreshActiveMessages();
		await conversationsStore.branchAboveReady();

		expect(ids()).toEqual(realBranch());
	});
});

describe('BranchAbove drops an answer that is no longer wanted', () => {
	const msg = (id: string) => ({ id }) as DatabaseMessage;

	it('a slow read that lands after a newer one does not replace it', async () => {
		const above = new BranchAbove();
		let late: (m: DatabaseMessage[]) => void = () => {};
		const slow = new Promise<DatabaseMessage[]>((resolve) => (late = resolve));

		const first = above.refresh(true, () => slow);
		const second = above.refresh(true, async () => [msg('new'), msg('w')]);

		await second;
		late([msg('old'), msg('w')]);
		await first;

		expect(above.before(msg('w')).map((m) => m.id)).toEqual(['new']);
	});

	it('a read that lands after clear() is dropped', async () => {
		const above = new BranchAbove();
		let late: (m: DatabaseMessage[]) => void = () => {};
		const slow = new Promise<DatabaseMessage[]>((resolve) => (late = resolve));
		const read = above.refresh(true, () => slow);

		above.clear();
		late([msg('old'), msg('w')]);
		await read;

		expect(above.before(msg('w'))).toEqual([]);
	});
});

describe('a sibling refresh for a chat that was left', () => {
	it('does not ask the store for the old chat once another chat is open', async () => {
		const calls: string[] = [];
		let release: () => void = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		let win: DatabaseMessage[] = [];
		const path = Array.from({ length: 120 }, (_, n) => ({
			children: [],
			content: `m${n}`,
			convId: 'c1',
			id: `p${String(n).padStart(4, '0')}`,
			parent: n === 0 ? null : `p${String(n - 1).padStart(4, '0')}`,
			role: 'user',
			timestamp: n,
			type: 'user'
		})) as DatabaseMessage[];
		const fetcher: PathFetcher = async (conv, request) => {
			calls.push(`${conv}:${request.through ? 'through' : request.cursor ? 'older' : 'newest'}`);

			if (request.cursor && !request.through) await held;

			const end = request.cursor ? path.findIndex((m) => m.id === request.cursor) + 1 : path.length;
			const start = Math.max(0, end - (request.limit ?? 50));

			return {
				hasMore: start > 0,
				items: path.slice(start, end),
				leaf: path[end - 1].id,
				nextCursor: start > 0 ? path[start - 1].id : null,
				siblings: {},
				system: null
			} satisfies PathPage;
		};
		const paging = new ChatPaging({ get: () => win, set: (next) => (win = next) }, fetcher);

		await paging.open('c1');

		const older = paging.loadOlder();
		const refreshed = paging.refreshSiblings();

		await paging.open('c2');
		release();
		await Promise.all([older, refreshed]);

		expect(calls.filter((c) => c.startsWith('c1:through'))).toEqual([]);
	});
});

describe('a sibling refresh while an older page lands (finding 4)', () => {
	it('the older page keeps its sibling info', async () => {
		const path = Array.from({ length: 120 }, (_, n) => ({
			children: [],
			content: `m${n}`,
			convId: 'c1',
			id: `p${String(n).padStart(4, '0')}`,
			parent: n === 0 ? null : `p${String(n - 1).padStart(4, '0')}`,
			role: 'user',
			timestamp: n,
			type: 'user'
		})) as DatabaseMessage[];
		let win: DatabaseMessage[] = [];
		let release: () => void = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		const info = { currentIndex: 0, siblingIds: ['x', 'y'], total: 2 };
		const fetcher: PathFetcher = async (_c, request) => {
			// the sibling read is slow; the older page that lands meanwhile knows a sibling of p0010
			if (request.through !== undefined) await held;

			const end = request.cursor ? path.findIndex((m) => m.id === request.cursor) + 1 : path.length;
			const start = Math.max(0, end - (request.limit ?? 50));

			const older = Boolean(request.cursor && !request.through);

			return {
				hasMore: start > 0,
				items: path.slice(start, end),
				leaf: path[end - 1].id,
				nextCursor: start > 0 ? path[start - 1].id : null,
				siblings: older ? { p0010: info } : ({} as Record<string, typeof info>),
				system: null
			} satisfies PathPage;
		};
		const paging = new ChatPaging({ get: () => win, set: (next) => (win = next) }, fetcher);

		await paging.open('c1');

		const refreshed = paging.refreshSiblings();

		await paging.loadOlder();
		release();
		await refreshed;

		expect(paging.siblingsOf('p0010')).toEqual(info);
	});
});

describe('the Context tab counts the whole branch', () => {
	it('hands the counter the messages above the window too', async () => {
		const seen: number[] = [];

		vi.spyOn(tokenCounter, 'countMany').mockImplementation(async (texts: string[]) => {
			seen.push(texts.length);

			return texts.map(() => ({ exact: true, tokens: 1 }));
		});
		vi.spyOn(tokenCounter, 'countTools').mockResolvedValue({ exact: true, tokens: 0 });
		vi.spyOn(tokenCounter, 'count').mockResolvedValue({ exact: true, tokens: 0 });
		vi.spyOn(tokenCounter, 'formatting').mockResolvedValue({ exact: true, tokens: 0 } as never);

		await contextPanel.refresh('long');

		// the first call is the branch's own texts: 120 messages plus the system prompt, far more than the 50 of the window
		expect(seen[0]).toBeGreaterThan(100);
	});
});

describe('the system prompt put into the window supersedes a branch switch still loading (finding 5)', () => {
	function hold(): () => void {
		let release: () => void = () => {};

		gate.wait = new Promise<void>((resolve) => {
			release = () => {
				gate.wait = null;
				resolve();
			};
		});

		return release;
	}

	it('a new system prompt stays in the window when the old answer comes', async () => {
		db.messages.clear();
		db.seed(120);
		expect(await conversationsStore.loadConversation('long')).toBe(true);

		const release = hold();
		const reload = conversationsStore.paging.reload();

		await chatStore.addSystemPrompt();
		release();
		await reload;

		expect(conversationsStore.activeMessages[0].role).toBe('system');
	});

	it('an existing system prompt shown for editing stays in the window when the old answer comes', async () => {
		const release = hold();
		const reload = conversationsStore.paging.reload();

		await chatStore.addSystemPrompt();
		release();
		await reload;

		expect(conversationsStore.activeMessages.some((m) => m.id === 'sys')).toBe(true);
	});
});
