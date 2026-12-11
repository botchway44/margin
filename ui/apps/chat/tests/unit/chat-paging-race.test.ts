// C-106 review: a branch switch (reload) while an older page is on its way must not let that old page land above the new window,
// and a page whose cursor message is gone must recover by reading the window again, not repeat the dead cursor.

import type { PathFetcher, PathRequest } from '#lib/services/chat-path.service.ts';
import { StoreError } from '#lib/services/store-error.ts';
import { ChatPaging } from '#lib/stores/conversations/chat-paging.svelte.ts';
import type { DatabaseMessage } from '#lib/types/database.js';
import { describe, expect, it } from 'vitest';

function mk(prefix: string, n: number, parent: string | null): DatabaseMessage {
	return {
		children: [],
		content: '',
		convId: 'c',
		id: prefix + n,
		parent,
		role: n % 2 ? 'assistant' : 'user',
		timestamp: n,
		type: 'text'
	} as DatabaseMessage;
}

// branch A: a0..a149; branch B forks after a120: a0..a120, b121..b200
const branchA: DatabaseMessage[] = Array.from({ length: 150 }, (_, i) =>
	mk('a', i, i ? `a${i - 1}` : null)
);
const branchB: DatabaseMessage[] = [
	...branchA.slice(0, 121),
	...Array.from({ length: 80 }, (_, k) => mk('b', 121 + k, k ? `b${120 + k}` : 'a120'))
];

function server(
	path: () => DatabaseMessage[],
	gate: { older: (() => void) | null; hold: boolean }
): PathFetcher {
	return async (_conv, request: PathRequest) => {
		const current = path();

		if (request.cursor && gate.hold) await new Promise<void>((resolve) => (gate.older = resolve));

		const end = request.cursor
			? current.findIndex((m) => m.id === request.cursor) + 1
			: current.length;

		if (request.cursor && end === 0)
			throw new StoreError(400, 'that page marker is not for this chat');

		let start = Math.max(0, end - (request.limit ?? 50));

		if (request.through) {
			const at = current.findIndex((m) => m.id === request.through);

			if (at < 0) throw new StoreError(400, 'not on the branch');

			start = Math.min(start, at);
		}

		return {
			hasMore: start > 0,
			items: current.slice(start, end),
			leaf: null,
			nextCursor: start > 0 ? current[start - 1].id : null,
			siblings: {},
			system: null
		};
	};
}

describe('a branch switch while an older page is on its way', () => {
	it('keeps the window one straight branch', async () => {
		let held: DatabaseMessage[] = [];
		let branch = branchA;

		const gate = { hold: true, older: null as (() => void) | null };
		const paging = new ChatPaging(
			{ get: () => held, set: (next) => (held = next) },
			server(() => branch, gate)
		);

		gate.hold = false;
		await paging.open('c');
		gate.hold = true;

		const older = paging.loadOlder(); // cursor a99, held back

		await Promise.resolve();
		await Promise.resolve();
		branch = branchB;
		gate.hold = false;
		await paging.reload(true); // navigateToSibling
		gate.older?.(); // the stale page lands now
		await older;

		for (let i = 1; i < held.length; i++)
			expect(held[i].parent, `chain broken at ${i}`).toBe(held[i - 1].id);

		expect(held.at(-1)?.id).toBe('b200');
		expect(paging.loadingOlder).toBe(false);
	});

	it('refreshSiblings waits for an older page that is on its way and keeps it (C-243), then reads the siblings of everything held', async () => {
		let held: DatabaseMessage[] = [];

		const gate = { hold: false, older: null as (() => void) | null };
		const requests: PathRequest[] = [];
		const inner = server(() => branchA, gate);
		const paging = new ChatPaging(
			{ get: () => held, set: (next) => (held = next) },
			(conv, request) => {
				requests.push(request);

				return inner(conv, request);
			}
		);

		await paging.open('c');
		gate.hold = true;

		const older = paging.loadOlder();

		await Promise.resolve();
		await Promise.resolve();
		gate.hold = false;

		const refreshed = paging.refreshSiblings();

		await Promise.resolve();
		gate.older?.();
		await older;
		await refreshed;

		expect(held).toHaveLength(100);
		// the sibling read came after the older page and went through the oldest message now held
		expect(requests.at(-1)?.through).toBe(held[0].id);
	});
});

describe('a cursor whose message is gone', () => {
	it('reads the window again instead of repeating the dead cursor', async () => {
		let held: DatabaseMessage[] = [];
		let branch = branchA;

		const gate = { hold: false, older: null as (() => void) | null };
		const paging = new ChatPaging(
			{ get: () => held, set: (next) => (held = next) },
			server(() => branch, gate)
		);

		await paging.open('c');
		branch = branchA.slice(0, 90).concat(branchA.slice(111)); // a90..a110 were deleted: the cursor a99 is gone
		await paging.loadOlder();

		expect(paging.error).toBeNull();
		expect(held.map((m) => m.id)).toContain('a149');
		expect(held.map((m) => m.id)).not.toContain('a105');
	});
});

describe('a jump counts as a load in flight', () => {
	it('shares the request with a scroll-up load that starts during it', async () => {
		let held: DatabaseMessage[] = [];
		let calls = 0;

		const base = server(() => branchA, { hold: false, older: null });
		const paging = new ChatPaging(
			{ get: () => held, set: (next) => (held = next) },
			async (conv, request) => {
				if (request.cursor) calls++;

				return base(conv, request);
			}
		);

		await paging.open('c');

		const jump = paging.loadThrough('a10');
		const scroll = paging.loadOlder();

		await Promise.all([jump, scroll]);

		expect(calls).toBe(1);
		expect(new Set(held.map((m) => m.id)).size).toBe(held.length);
	});
});
