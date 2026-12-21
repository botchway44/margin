// The lookup of a file tab's row (utils/file-locator.svelte.ts): a newer ask wins (tab X, then Y, then X again: the slow first answer must not land last), a store that did
// not answer is `failed` (the view offers Retry, and Retry asks again), and a file or folder that is gone is null, not failed.
import { FileLocator } from '#lib/utils/file-locator.svelte.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

const listing = (names: string[], chat = 'c1') => new Response(JSON.stringify({ entries: names.map((n) => ({ kind: 'file', modified: 1, name: n, open: `@chat/${chat}/work/${n}`, rel: `work/${n}`, size: 1, type: 'document' })) }));

describe('FileLocator', () => {
	it('finds the row, and says null for a file that is not there', async () => {
		vi.stubGlobal('fetch', async () => listing(['a.md']));

		const found = new FileLocator();

		await found.find('@chat/c1/work/a.md');
		expect(found.row?.name).toBe('a.md');
		await found.find('@chat/c1/work/gone.md');
		expect(found.row).toBeNull();
		expect(found.failed).toBe(false);
	});

	it('drops an older ask that answers after a newer one (X, Y, X again with a slow first X)', async () => {
		const held: ((r: Response) => void)[] = [];

		vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => held.push(resolve)));

		const loc = new FileLocator();
		const first = loc.find('@chat/c1/work/x.md');
		const middle = loc.find('@chat/c1/work/y.md');
		const last = loc.find('@chat/c1/work/x.md');

		held[2](listing([])); // the newest ask: x.md is gone
		await last;
		held[0](listing(['x.md'])); // the old ask for x.md answers late and says it is there
		held[1](listing(['y.md']));
		await Promise.all([first, middle]);
		expect(loc.path).toBe('@chat/c1/work/x.md');
		expect(loc.row).toBeNull();
	});

	it('is failed when the store does not answer, shows no row, and Retry asks again', async () => {
		vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));

		const loc = new FileLocator();

		await loc.find('@chat/c1/work/a.md');
		expect(loc.failed).toBe(true);
		expect(loc.row).toBeUndefined();
		vi.stubGlobal('fetch', async () => listing(['a.md']));
		await loc.find('@chat/c1/work/a.md');
		expect(loc.failed).toBe(false);
		expect(loc.row?.name).toBe('a.md');
	});

	it('forgets the tab: a late answer is dropped', async () => {
		let release: (r: Response) => void = () => undefined;

		vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (release = resolve)));

		const loc = new FileLocator();
		const pending = loc.find('@chat/c1/work/a.md');

		loc.forget();
		release(listing(['a.md']));
		await pending;
		expect(loc.row).toBeUndefined();
		expect(loc.path).toBeNull();
	});
});

describe('FileLocator, a file of an attached folder', () => {
	const KEY = 'a1b2c3d4e5f60718';
	const answer = (names: string[]) => new Response(JSON.stringify({ entries: names.map((n) => ({ kind: 'file', modified: 1, name: n, open: `@root/c1/${KEY}/${n}`, rel: n, size: 1, type: 'document' })) }));

	function stub(onDir: (path: string) => Response) {
		vi.stubGlobal('fetch', async (input: string) => {
			const url = new URL(input);

			return url.pathname === '/api/ui-token' ? new Response(JSON.stringify({ token: 't' })) : onDir(url.searchParams.get('path') ?? '');
		});
	}

	it('finds the row through the roots route', async () => {
		stub(() => answer(['a.md']));

		const loc = new FileLocator();

		await loc.find(`@root/c1/${KEY}/a.md`);
		expect(loc.row?.name).toBe('a.md');
		expect(loc.detached).toBe(false);
	});

	it('says "detached" (not "the file is gone") for a folder that is not attached any more, and clears it for the next tab', async () => {
		stub(() => new Response('{}', { status: 404 }));

		const loc = new FileLocator();

		await loc.find(`@root/c1/${KEY}/a.md`);
		expect(loc.row).toBeNull();
		expect(loc.detached).toBe(true);
		expect(loc.failed).toBe(false);
		stub(() => answer(['b.md']));
		await loc.find(`@root/c1/${KEY}/b.md`);
		expect(loc.detached).toBe(false);
		expect(loc.row?.name).toBe('b.md');
		loc.forget();
		expect(loc.detached).toBe(false);
	});

	it('a store that does not answer is failed (Retry), not detached', async () => {
		stub(() => new Response('{}', { status: 500 }));

		const loc = new FileLocator();

		await loc.find(`@root/c1/${KEY}/a.md`);
		expect(loc.failed).toBe(true);
		expect(loc.detached).toBe(false);
	});
});
