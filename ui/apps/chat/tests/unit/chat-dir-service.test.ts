// The Files browser's reader of one folder (services/chat-dir.service.ts): the store's answer is narrowed field by field, so a hostile or damaged answer never
// draws a half row or throws; a 404 is "gone"; any other failure is null (the view offers Retry); and a file tab's row is found in its own folder.
import { loadChatDir, locateFile, parseChatDir } from '#lib/services/chat-dir.service.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

const row = (over: object = {}) => ({ kind: 'file', modified: 5, name: 'a.md', open: '@chat/c1/work/a.md', rel: 'work/a.md', size: 3, type: 'document', ...over });

describe('parseChatDir', () => {
	it('reads rows, the counts and the flags', () => {
		const dir = parseChatDir('c1', { entries: [row({ kind: 'dir', name: 'charts', open: '@chat/c1/work/charts', rel: 'work/charts', type: 'folder' }), row()], hiddenCount: 3, more: 7, moreAtLeast: true, older: true, path: 'work' });

		expect(dir.entries.map((e) => [e.kind, e.name, e.type])).toEqual([
			['dir', 'charts', 'other'],
			['file', 'a.md', 'document']
		]);
		expect([dir.hiddenCount, dir.more, dir.moreAtLeast, dir.older, dir.path, dir.chat]).toEqual([3, 7, true, true, 'work', 'c1']);
	});

	it('drops a row without a name, a path or an open id, or with a kind that is not file or dir, and an unknown type is "other"', () => {
		const dir = parseChatDir('c1', { entries: [row({ name: undefined }), row({ rel: 5 }), row({ open: null }), row({ kind: 'link' }), 7, null, 'x', row({ type: '<script>' })] });

		expect(dir.entries).toHaveLength(1);
		expect(dir.entries[0].type).toBe('other');
	});

	it('survives an answer of the wrong shape', () => {
		expect(parseChatDir('c1', { entries: 'no', hiddenCount: 'many', more: -4, older: 'yes' })).toEqual({ chat: 'c1', entries: [], hiddenCount: 0, more: 0, moreAtLeast: false, older: false, path: '' });
		expect(parseChatDir('c1', {}).entries).toEqual([]);
	});
});

describe('loadChatDir', () => {
	it('asks for the chat, the folder and the switch, each quoted', async () => {
		const urls: string[] = [];

		vi.stubGlobal('fetch', async (url: string) => {
			urls.push(url);

			return new Response(JSON.stringify({ entries: [row()], path: 'work/a b' }));
		});

		const dir = await loadChatDir('c1', 'work/a b&c', true);
		const url = new URL(urls[0]);

		expect(url.pathname).toBe('/api/artifacts/dir');
		expect([url.searchParams.get('chat'), url.searchParams.get('path'), url.searchParams.get('hidden')]).toEqual(['c1', 'work/a b&c', '1']);
		expect(typeof dir === 'object' && dir?.entries.length).toBe(1);
	});

	it('says gone for a 404, null for any other failure, a thrown error and a body that is not an object', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
		expect(await loadChatDir('c1', 'work/x', false)).toBe('gone');
		vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
		expect(await loadChatDir('c1', 'work', false)).toBeNull();
		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('down'))));
		expect(await loadChatDir('c1', 'work', false)).toBeNull();
		vi.stubGlobal('fetch', vi.fn(async () => new Response('null')));
		expect(await loadChatDir('c1', 'work', false)).toBeNull();
	});
});

describe('locateFile', () => {
	it("finds a file tab's row in its own folder, noise included", async () => {
		const urls: string[] = [];

		vi.stubGlobal('fetch', async (url: string) => {
			urls.push(url);

			return new Response(JSON.stringify({ entries: [row({ name: 'b.png', open: '@chat/c1/work/charts/b.png', rel: 'work/charts/b.png', type: 'image' })] }));
		});

		const found = await locateFile('@chat/c1/work/charts/b.png');
		const url = new URL(urls[0]);

		expect(found?.name).toBe('b.png');
		expect(found?.kind).toBe('image');
		expect([url.searchParams.get('path'), url.searchParams.get('hidden')]).toEqual(['work/charts', '1']);
	});

	it('is null when the file or its folder is gone or it is a sandbox path, and undefined when the store did not answer', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ entries: [] }))));
		expect(await locateFile('@chat/c1/work/gone.md')).toBeNull();
		expect(await locateFile('plain/path.md')).toBeNull();
		vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
		expect(await locateFile('@chat/c1/work/x/y.md')).toBeNull();
		vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
		expect(await locateFile('@chat/c1/work/y.md')).toBeUndefined();
	});
});
