// C-106: a long chat is held a page at a time. The paging state: open, scroll-up load, two loads that race, a jump to a message above the window.

import type { PathFetcher, PathPage, PathRequest } from '#lib/services/chat-path.service.ts';
import { ChatPaging } from '#lib/stores/conversations/chat-paging.svelte.ts';
import type { DatabaseMessage } from '#lib/types/database.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const TOTAL = 230;

function message(n: number, extra: Partial<DatabaseMessage> = {}): DatabaseMessage {
	return {
		children: [],
		content: `m${n}`,
		convId: 'c1',
		id: `m${String(n).padStart(4, '0')}`,
		parent: n === 0 ? null : `m${String(n - 1).padStart(4, '0')}`,
		role: n % 2 ? 'assistant' : 'user',
		timestamp: n,
		type: n % 2 ? 'assistant' : 'user',
		...extra
	} as DatabaseMessage;
}

const path = Array.from({ length: TOTAL }, (_, n) => message(n));
const requests: PathRequest[] = [];

let gate: Promise<void> | null = null;

/** A fake store over one straight branch: the same contract as GET /api/conversations/<id>/messages. */
const fetcher: PathFetcher = async (_conv, request) => {
	requests.push(request);

	if (gate) await gate;

	const end = request.cursor ? path.findIndex((m) => m.id === request.cursor) + 1 : path.length;
	const limit = request.limit ?? 50;

	let start = Math.max(0, end - limit);

	if (request.through) {
		const at = path.findIndex((m) => m.id === request.through);

		if (at < 0 || at >= end) throw new Error('not on the branch');

		start = Math.min(start, at);
	}

	return {
		hasMore: start > 0,
		items: path.slice(start, end),
		leaf: path[end - 1].id,
		nextCursor: start > 0 ? path[start - 1].id : null,
		siblings:
			start <= 100 && 100 < end
				? { [path[100].id]: { currentIndex: 0, siblingIds: ['x', 'y'], total: 2 } }
				: {},
		system: request.cursor ? null : message(900, { id: 'sys', role: 'system', type: 'system' })
	} satisfies PathPage;
};

let held: DatabaseMessage[] = [];
let paging: ChatPaging;

beforeEach(() => {
	requests.length = 0;
	gate = null;
	held = [];
	paging = new ChatPaging({ get: () => held, set: (next) => (held = next) }, fetcher);
});

describe('opening a chat', () => {
	it('holds only the newest page and says there is more above', async () => {
		await paging.open('c1');

		expect(held.map((m) => m.id)).toEqual(path.slice(-50).map((m) => m.id));
		expect(paging.hasOlder).toBe(true);
		expect(requests).toEqual([{ limit: 50 }]);
		expect(paging.system?.id).toBe('sys');
	});

	it('runs the caller before the window is set, in the same step', async () => {
		let seen: number | null = null;

		await paging.open('c1', () => (seen = held.length));

		expect(seen).toBe(0);
		expect(held).toHaveLength(50);
	});

	it('drops a page that arrives after another chat was opened', async () => {
		let release: () => void = () => {};

		gate = new Promise((resolve) => (release = resolve));
		const first = paging.open('c1');

		gate = null;
		await paging.open('c2');
		release();

		expect(await first).toBeNull();
	});
});

describe('scrolling up', () => {
	it('adds each older page above, once, until the start', async () => {
		await paging.open('c1');
		for (let i = 0; i < 10 && paging.hasOlder; i++) await paging.loadOlder();

		expect(held.map((m) => m.id)).toEqual(path.map((m) => m.id));
		expect(paging.hasOlder).toBe(false);

		await paging.loadOlder(); // nothing left: no request
		expect(requests).toHaveLength(5);
	});

	it('shares one request when two loads race', async () => {
		await paging.open('c1');
		let release: () => void = () => {};

		gate = new Promise((resolve) => (release = resolve));
		const a = paging.loadOlder();
		const b = paging.loadOlder();

		expect(paging.loadingOlder).toBe(true);
		release();
		await Promise.all([a, b]);

		expect(requests).toHaveLength(2); // the open, and ONE older page
		expect(held).toHaveLength(100);
		expect(new Set(held.map((m) => m.id)).size).toBe(100);
	});

	it('keeps what is held and offers a retry when a page fails', async () => {
		await paging.open('c1');
		const broken = new ChatPaging(
			{ get: () => held, set: (next) => (held = next) },
			async (c, r) => {
				if (r.cursor) throw new Error('store down');

				return fetcher(c, r);
			}
		);

		await broken.open('c1');
		await broken.loadOlder();

		expect(broken.error).toBe('store down');
		expect(held).toHaveLength(50);
		expect(broken.hasOlder).toBe(true);
		expect(broken.loadingOlder).toBe(false);
	});

	it('puts the system prompt first when an older page arrives', async () => {
		await paging.open('c1');
		held = [message(900, { id: 'sys', role: 'system', type: 'system' }), ...held];
		await paging.loadOlder();

		expect(held[0].id).toBe('sys');
		expect(held[1].id).toBe(path[130].id);
	});

	it('a system prompt in the window is never the stretch a reload or a sibling refresh reads through', async () => {
		await paging.open('c1');
		held = [message(900, { id: 'sys', role: 'system', type: 'system' }), ...held];
		requests.length = 0;
		await paging.reload();
		await paging.refreshSiblings();

		expect(requests).toHaveLength(2);
		expect(requests[0].through).toBe(path[180].id);
		expect(requests.some((r) => r.through === 'sys')).toBe(false);
	});

	it('keeps sibling info for messages in every page it loaded', async () => {
		await paging.open('c1');
		expect(paging.siblingsOf(path[100].id)).toBeNull(); // not in the newest page
		await paging.loadOlder();
		await paging.loadOlder();
		expect(paging.siblingsOf(path[100].id)?.total).toBe(2);
		expect(paging.siblingsOf(path[229].id)).toBeNull();
	});
});

describe('jumping to a message above the window', () => {
	it('loads nothing when the message is already held', async () => {
		await paging.open('c1');

		expect(await paging.loadThrough(path[229].id)).toBe(true);
		expect(requests).toHaveLength(1);
	});

	it('reads older pages until the message is held', async () => {
		await paging.open('c1');

		expect(await paging.loadThrough(path[20].id)).toBe(true);
		expect(held.some((m) => m.id === path[20].id)).toBe(true);
		expect(held.at(-1)?.id).toBe(path[229].id);
		expect(new Set(held.map((m) => m.id)).size).toBe(held.length);
	});

	it('says no for a message that is not on the branch, and holds what it had', async () => {
		await paging.open('c1');

		expect(await paging.loadThrough('elsewhere')).toBe(false);
		expect(held).toHaveLength(50);
		expect(paging.loadingOlder).toBe(false);
	});
});

describe('after a branch change', () => {
	it('reload keeps the stretch held', async () => {
		await paging.open('c1');
		await paging.loadOlder();
		requests.length = 0;
		await paging.reload();

		expect(requests[0]).toEqual({ limit: 100, through: path[130].id });
		expect(held).toHaveLength(100);
	});

	it('a switch of branch (fresh) reads only the newest page', async () => {
		await paging.open('c1');
		await paging.loadOlder();
		requests.length = 0;
		await paging.reload(true);

		expect(requests[0]).toEqual({ limit: 100, through: null });
	});

	it('falls back to the newest page when the oldest held message left the branch', async () => {
		const flaky = vi.fn<PathFetcher>(async (c, r) => {
			if (r.through) throw new Error('not on the branch');

			return fetcher(c, r);
		});
		const p = new ChatPaging({ get: () => held, set: (next) => (held = next) }, flaky);

		await p.open('c1');
		await p.reload();

		expect(held).toHaveLength(50);
	});
});
