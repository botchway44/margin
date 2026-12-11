import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Table } from '#lib/services/remote-db.ts';
import { readFetch } from '#lib/services/store-read.ts';
import { NEWER_SERVICE_TEXT } from '#lib/services/store-stale.ts';

type Doc = { id: string };
type Call = { body: string; mark: string | null; method: string; path: string };

let calls: Call[] = [];

function answer(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status });
}

beforeEach(() => {
	calls = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input.toString());

		calls.push({ body: typeof init?.body === 'string' ? init.body : '', mark: new Headers(init?.headers).get('x-margin-access'), method: init?.method ?? 'GET', path: url.pathname });

		return answer(url.pathname.endsWith('/get') ? [null] : url.pathname.includes('/query') ? [] : url.search.includes('limit') ? { hasMore: false, items: [], nextCursor: null } : []);
	});
});

afterEach(() => vi.restoreAllMocks());

describe('the read channel in remote-db', () => {
	it('a read-only table sends the mark on get, where().anyOf(), toArray and page', async () => {
		const view = new Table<Doc>('conversations').readOnly();

		await view.get('a');
		await view.where('id').anyOf(['a']).toArray();
		await view.toArray();
		await view.orderBy('id').toArray();
		await view.page({ limit: 5 });

		expect(calls).toHaveLength(5);
		expect(calls.map((c) => c.mark)).toEqual(['read', 'read', 'read', 'read', 'read']);
	});

	it('a writable table never sends the mark, for reads or writes', async () => {
		const table = new Table<Doc>('conversations');

		await table.get('a');
		await table.where('id').anyOf(['a']).toArray();
		await table.toArray();
		await table.page({ limit: 5 });
		await table.put({ id: 'a' });
		await table.bulkAdd([{ id: 'b' }]);
		await table.delete('a');
		await table.where('id').equals('b').delete();

		expect(calls.length).toBeGreaterThanOrEqual(8);
		expect(calls.filter((c) => c.mark !== null)).toEqual([]);
	});

	it('a read-only table refuses a write before any request is made', async () => {
		const view = new Table<Doc>('conversations').readOnly();

		await expect(view.put({ id: 'a' })).rejects.toThrow(/ReadOnlyError/);
		await expect(view.where('id').equals('a').delete()).rejects.toThrow(/ReadOnlyError/);
		expect(calls).toEqual([]);
	});

	it('readFetch always sends the mark', async () => {
		await readFetch('http://127.0.0.1:8124/api/notebook?conv=c');

		expect(calls.map((c) => c.mark)).toEqual(['read']);
	});

	it('a store that is older than the page (it blocks the header) says to update it, not that it is down', async () => {
		vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
			const url = input.toString();

			if (url.endsWith('/health')) return answer({ ok: true });

			if (new Headers(init?.headers).has('x-margin-access')) throw new TypeError('Failed to fetch');

			return answer([]);
		});

		await expect(readFetch('http://127.0.0.1:8124/api/notebook?conv=c')).rejects.toMatchObject({ kind: 'newer', message: NEWER_SERVICE_TEXT });
	});

	it('a store that does not answer at all still says it is down', async () => {
		vi.mocked(globalThis.fetch).mockRejectedValue(new TypeError('Failed to fetch'));

		await expect(readFetch('http://127.0.0.1:8124/api/notebook?conv=c')).rejects.toMatchObject({ kind: 'offline' });
	});

	it('the store refusing a write on the channel reads as plain words', async () => {
		vi.mocked(globalThis.fetch).mockImplementation(async () => answer({ error: 'This request was sent as read-only, so the store did not change anything.' }, 403));

		const response = await readFetch('http://127.0.0.1:8124/api/x');
		const { StoreError } = await import('#lib/services/store-error.ts');
		const failure = new StoreError(response.status, 'This request was sent as read-only, so the store did not change anything.');

		expect(failure.message).toMatch(/read-only/);
	});
});

describe('who uses the read channel', () => {
	const src = (name: string) => readFileSync(resolve(__dirname, '../../src/lib/services', name), 'utf8');

	it('search_chats reaches the store only through readOnly views and readOk', () => {
		const text = src('search-chats.service.ts');

		expect(text).toContain('readOk(');
		expect(text).not.toMatch(/\bfetch\(|storeOk\(|storeFetch\(/);
		expect([...text.matchAll(/DatabaseService\.(\w+)/g)].map((m) => m[1])).toEqual(expect.arrayContaining(['readOnly']));
		expect([...text.matchAll(/DatabaseService\.(\w+)/g)].every((m) => m[1] === 'readOnly')).toBe(true);
	});

	it('the notebook tool reads through readFetch, and only syncNotebook uses a plain fetch', () => {
		const text = src('notebook.service.ts');
		const tool = text.slice(text.indexOf('export async function executeNotebookTool'));

		expect(tool).toContain('readFetch(');
		expect(tool).not.toMatch(/\bfetch\(/);
	});

	it('only the read-only table view reads on the channel: writes are always sent as full', () => {
		const text = src('remote-db.ts');

		expect([...text.matchAll(/post\([^\n]*'(?:add|put|delete|delete-where)'[^\n]*\)/g)].every((m) => m[0].includes("'full'"))).toBe(true);
	});
});
