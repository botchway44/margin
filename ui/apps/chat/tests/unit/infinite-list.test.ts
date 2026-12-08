import { describe, expect, it } from 'vitest';
import { InfiniteList, type Page } from '../../src/lib/utils/infinite-list.svelte.ts';
import { rememberScroll, savedScroll } from '../../src/lib/utils/keep-scroll.ts';

type Row = { id: string; t: number };

/** A fake store: newest first, `size` rows a page, the cursor is the index of the next row (a stand-in for the real opaque one). */
function source(total: number, size: number) {
	let rows: Row[] = Array.from({ length: total }, (_, n) => ({ id: `r${total - n}`, t: total - n }));
	const calls: (string | null)[] = [];
	const load = async (cursor: string | null): Promise<Page<Row>> => {
		calls.push(cursor);
		const start = cursor ? rows.findIndex((r) => r.id === cursor) + 1 : 0;
		const items = rows.slice(start, start + size);

		return { hasMore: start + size < rows.length, items, nextCursor: start + size < rows.length ? items[items.length - 1].id : null };
	};

	return { calls, load, set: (next: Row[]) => (rows = next) };
}

const list = (src: ReturnType<typeof source>) => new InfiniteList<Row>(src.load, (r) => r.id, (r) => r.t);

describe('InfiniteList', () => {
	it('loads the first page only, and says there is more', async () => {
		const src = source(120, 50);
		const l = list(src);

		await l.loadFirst();

		expect(l.items).toHaveLength(50);
		expect(l.hasMore).toBe(true);
		expect(l.loaded).toBe(true);
		expect(src.calls).toEqual([null]);
	});

	it('loadMore appends the next page and stops at the end', async () => {
		const src = source(120, 50);
		const l = list(src);

		await l.loadFirst();
		await l.loadMore();
		await l.loadMore();
		await l.loadMore(); // nothing left: no request

		expect(l.items.map((r) => r.id)).toEqual(Array.from({ length: 120 }, (_, n) => `r${120 - n}`));
		expect(l.hasMore).toBe(false);
		expect(src.calls).toHaveLength(3);
	});

	it('two loadMore calls at once make one request (a scroll event fires many times)', async () => {
		const src = source(120, 50);
		const l = list(src);

		await l.loadFirst();
		await Promise.all([l.loadMore(), l.loadMore(), l.loadMore()]);

		expect(src.calls).toHaveLength(2);
		expect(l.items).toHaveLength(100);
	});

	it('a failed page keeps what is shown, says why, and can be retried', async () => {
		let fail = false;
		const src = source(120, 50);
		const l = new InfiniteList<Row>(async (cursor) => { if (fail) throw new Error('store is down'); return src.load(cursor); }, (r) => r.id, (r) => r.t);

		await l.loadFirst();
		fail = true;
		await l.loadMore();

		expect(l.items).toHaveLength(50);
		expect(l.error).toBe('store is down');
		expect(l.hasMore).toBe(true);

		fail = false;
		await l.loadMore();

		expect(l.items).toHaveLength(100);
		expect(l.error).toBeNull();
	});

	it('an answer from before a reset is dropped', async () => {
		const src = source(120, 50);
		const l = list(src);

		await l.loadFirst();

		const stale = l.loadMore();
		const fresh = l.loadFirst();

		await Promise.all([stale, fresh]);

		expect(l.items).toHaveLength(50);
	});

	it('refreshHead puts new rows on top and keeps the pages already loaded, dropping rows deleted from the top', async () => {
		const src = source(120, 50);
		const l = list(src);

		await l.loadFirst();
		await l.loadMore();
		src.set([{ id: 'r121', t: 121 }, ...Array.from({ length: 120 }, (_, n) => ({ id: `r${120 - n}`, t: 120 - n })).filter((r) => r.id !== 'r119')]);
		await l.refreshHead();

		const ids = l.items.map((r) => r.id);

		expect(ids[0]).toBe('r121');
		expect(ids).not.toContain('r119');
		expect(new Set(ids).size).toBe(ids.length);
		expect(ids).toHaveLength(100);
		expect(l.hasMore).toBe(true);
	});

	it('an empty list is loaded, not loading', async () => {
		const l = list(source(0, 50));

		await l.loadFirst();

		expect(l.loaded).toBe(true);
		expect(l.items).toEqual([]);
		expect(l.hasMore).toBe(false);
	});

	it('remove drops rows by key', async () => {
		const l = list(source(10, 50));

		await l.loadFirst();
		l.remove(['r10', 'r9']);

		expect(l.items).toHaveLength(8);
	});
});

describe('rememberScroll', () => {
	it('keeps where each list was scrolled to, by name', () => {
		rememberScroll('updates', 480);
		rememberScroll('chats', 12);

		expect(savedScroll('updates')).toBe(480);
		expect(savedScroll('chats')).toBe(12);
		expect(savedScroll('never-seen')).toBe(0);
	});
});
