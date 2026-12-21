// The folders attached to a chat, for the Files panel (services/chat-roots.service.ts, C-497 S2): the tab id `@root/<chat>/<key>/<rel>` taken apart, the three routes with the page
// token, a stale key (404) as "gone" and never a crash, and one test per viewer type that an attached folder's file resolves to the same viewer as a chat's own file.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'a1b2c3d4e5f60718';
const OTHER = '0123456789abcdef';

interface Call {
	url: URL;
	token: string | null;
}

let calls: Call[] = [];

type Handler = (url: URL) => Response;

function stub(handler: Handler, tokens: string[] = ['tok']): void {
	let issued = 0;

	vi.stubGlobal('fetch', (input: string, init?: { headers?: Record<string, string> }) => {
		const url = new URL(input);

		if (url.pathname === '/api/ui-token') return Promise.resolve(new Response(JSON.stringify({ token: tokens[Math.min(issued++, tokens.length - 1)] })));

		calls.push({ token: init?.headers?.['x-margin-ui'] ?? null, url });

		return Promise.resolve(handler(url));
	});
}

const entry = (name: string, kind: 'dir' | 'file', type: string, rel: string, chat = 'c1', key = KEY) => ({ kind, modified: 5, name, open: `@root/${chat}/${key}/${rel}`, rel, size: 9, type });
const dirAnswer = (path: string, entries: object[]) => new Response(JSON.stringify({ chat: 'c1', entries, hiddenCount: 0, more: 0, path, root: KEY }));

beforeEach(() => {
	calls = [];
	vi.resetModules();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('the id of a file tab in an attached folder', () => {
	it('is taken apart into chat, key and path, and put back together', async () => {
		const { isRootId, parseRootId, rootId } = await import('#lib/services/chat-roots.service.ts');

		expect(parseRootId(`@root/c1/${KEY}/docs/a.md`)).toEqual({ chat: 'c1', key: KEY, rel: 'docs/a.md' });
		expect(parseRootId(`@root/c1/${KEY}`)).toEqual({ chat: 'c1', key: KEY, rel: '' });
		expect(rootId('c1', KEY, 'docs/a.md')).toBe(`@root/c1/${KEY}/docs/a.md`);
		expect(rootId('c1', KEY, '')).toBe(`@root/c1/${KEY}`);
		expect(isRootId(`@root/c1/${KEY}/x`)).toBe(true);
		expect(isRootId('@chat/c1/work/x')).toBe(false);
	});

	it('refuses what the store would refuse: a key that is not 16 hex characters, a dot or empty piece, a chat id of another kind', async () => {
		const { parseRootId } = await import('#lib/services/chat-roots.service.ts');

		expect(parseRootId('@root/c1/chat/x.md')).toBeNull(); // "chat" is the work folder: its files are `@chat/...`
		expect(parseRootId('@root/c1/ZZZZ/x.md')).toBeNull();
		expect(parseRootId(`@root/c1/${KEY}/../x`)).toBeNull();
		expect(parseRootId(`@root/c1/${KEY}/.versions/x`)).toBeNull();
		expect(parseRootId(`@root/c1/${KEY}/.env`)).toEqual({ chat: 'c1', key: KEY, rel: '.env' });
		expect(parseRootId(`@root/c1/${KEY}/docs/.github/x`)).toEqual({ chat: 'c1', key: KEY, rel: 'docs/.github/x' });
		expect(parseRootId(`@root/c1/${KEY}/a//b`)).toBeNull();
		expect(parseRootId(`@root/c 1/${KEY}/a.md`)).toBeNull(); // a chat piece is a chat id: A-Z a-z 0-9 _ -
		expect(parseRootId(`@root/${'c'.repeat(81)}/${KEY}/a.md`)).toBeNull();
		expect(parseRootId(`@root/c%2F1/${KEY}/a.md`)).toBeNull();
		expect(parseRootId(`@chat/c1/${KEY}/x`)).toBeNull();
		expect(parseRootId('')).toBeNull();
	});
});

describe('the three routes', () => {
	it('reads the roots with the page token and narrows each row', async () => {
		stub(() => new Response(JSON.stringify({ chat: 'c1', leftOut: { count: 1, reasons: ['your home folder'] }, roots: [{ access: 'always', attached: false, isCwd: true, key: 'chat', label: 'Made in this chat', own: true, path: '', status: 'ok' }, { access: 'ask', attached: true, isCwd: false, key: KEY, label: 'Papers', own: false, path: '~/Papers', status: 'ok' }, { nope: 1 }] })));

		const { loadChatRoots } = await import('#lib/services/chat-roots.service.ts');
		const got = await loadChatRoots('c1');

		expect(calls).toHaveLength(1);
		expect(calls[0].url.pathname).toBe('/api/artifacts/roots');
		expect(calls[0].url.searchParams.get('chat')).toBe('c1');
		expect(calls[0].token).toBe('tok');
		expect(got?.roots.map((r) => [r.key, r.label, r.path, r.own, r.attached, r.isCwd])).toEqual([
			['chat', 'Made in this chat', '', true, false, true],
			[KEY, 'Papers', '~/Papers', false, true, false]
		]);
		expect(got?.leftOut).toEqual({ count: 1, reasons: ['your home folder'] });
	});

	it('says null (not a crash) when the store does not answer or answers nonsense', async () => {
		const { loadChatRoots, loadRootDir } = await import('#lib/services/chat-roots.service.ts');

		stub(() => new Response('{}', { status: 500 }));
		expect(await loadChatRoots('c1')).toBeNull();
		expect(await loadRootDir('c1', KEY, '')).toBeNull();
		vi.stubGlobal('fetch', () => Promise.reject(new Error('down')));
		expect(await loadChatRoots('c1')).toBeNull();
		expect(await loadRootDir('c1', KEY, '')).toBeNull();
	});

	it('reads one level of an attached folder: the key, the path and the switch go as they are, with the token', async () => {
		stub((url) => dirAnswer(url.searchParams.get('path') ?? '', [entry('sub', 'dir', 'other', 'sub'), entry('a.md', 'file', 'document', 'a.md')]));

		const { loadRootDir } = await import('#lib/services/chat-roots.service.ts');
		const got = await loadRootDir('c1', KEY, 'sub dir');

		expect(calls[0].url.pathname).toBe('/api/artifacts/rootdir');
		expect(calls[0].url.searchParams.get('root')).toBe(KEY);
		expect(calls[0].url.searchParams.get('path')).toBe('sub dir');
		expect(calls[0].url.searchParams.has('hidden')).toBe(false);
		expect(calls[0].token).toBe('tok');
		expect(typeof got === 'object' && got !== null && got.entries.map((e) => [e.name, e.kind, e.open])).toEqual([
			['sub', 'dir', `@root/c1/${KEY}/sub`],
			['a.md', 'file', `@root/c1/${KEY}/a.md`]
		]);
	});

	it('answers "gone" to a 404 (a key taken off the project, another chat\'s key) and "refused" to a 400', async () => {
		const { loadRootDir } = await import('#lib/services/chat-roots.service.ts');

		stub(() => new Response('{"error":"No such folder."}', { status: 404 }));
		expect(await loadRootDir('c1', OTHER, '')).toBe('gone');
		stub(() => new Response('{"error":"That is not a folder of this chat."}', { status: 400 }));
		expect(await loadRootDir('c1', KEY, 'a//b')).toBe('refused');
	});

	it('asks for the token again, once, when the store was restarted (403 to the old one)', async () => {
		stub((url) => (calls.length === 1 ? new Response('{}', { status: 403 }) : dirAnswer(url.searchParams.get('path') ?? '', [])), ['old', 'new']);

		const { loadRootDir } = await import('#lib/services/chat-roots.service.ts');
		const got = await loadRootDir('c1', KEY, '');

		expect(calls.map((c) => c.token)).toEqual(['old', 'new']);
		expect(typeof got).toBe('object');
	});
});

describe('opening a file of an attached folder', () => {
	it('is read from the rootfile route with the token, never from the chat-file route', async () => {
		stub(() => new Response('# hi'));

		const { artifactUrl, fetchArtifact } = await import('#lib/services/home.service.ts');
		const id = `@root/c1/${KEY}/docs/a b.md`;
		const response = await fetchArtifact(id, AbortSignal.timeout(1000));

		expect(await response.text()).toBe('# hi');
		expect(calls[0].url.pathname).toBe('/api/artifacts/rootfile');
		expect(calls[0].url.searchParams.get('chat')).toBe('c1');
		expect(calls[0].url.searchParams.get('root')).toBe(KEY);
		expect(calls[0].url.searchParams.get('path')).toBe('docs/a b.md');
		expect(calls[0].token).toBe('tok');
		expect(artifactUrl(id)).toContain('/api/artifacts/rootfile?');
		expect(artifactUrl('@chat/c1/work/a.md')).toContain('/api/artifacts/file?path=');
	});

	it('a chat file is still read by its address with no token', async () => {
		stub(() => new Response('x'));

		const { fetchArtifact } = await import('#lib/services/home.service.ts');

		await fetchArtifact('@chat/c1/work/a.md', AbortSignal.timeout(1000));
		expect(calls[0].url.pathname).toBe('/api/artifacts/file');
		expect(calls[0].token).toBeNull();
	});

	it('a stale key answers 404 and the reader sees a failed answer, not an exception', async () => {
		stub(() => new Response('{"error":"No such folder."}', { status: 404 }));

		const { fetchArtifact } = await import('#lib/services/home.service.ts');
		const response = await fetchArtifact(`@root/c1/${OTHER}/a.md`, AbortSignal.timeout(1000));

		expect(response.ok).toBe(false);
		expect(response.status).toBe(404);
	});

	it('is saved as a copy through a download link on the bytes (no popup), and the object address is given back', async () => {
		const { saveArtifactCopy } = await import('#lib/services/home.service.ts');
		const clicked: { download: string; href: string }[] = [];
		const revoked: string[] = [];
		const open = vi.fn();

		vi.useFakeTimers();
		vi.stubGlobal('window', { open });
		vi.stubGlobal('document', {
			body: { append: () => undefined },
			createElement: () => {
				const link = { click: () => clicked.push({ download: link.download, href: link.href }), download: '', href: '', rel: '', remove: () => undefined };

				return link;
			}
		});
		// a subclass, so the real URL class is never changed (unstubAllGlobals puts it back)
		class StubUrl extends URL {
			static createObjectURL = (): string => 'blob:x1';
			static revokeObjectURL = (u: string): void => void revoked.push(u);
		}

		vi.stubGlobal('URL', StubUrl);
		stub(() => new Response('bytes', { headers: { 'content-type': 'application/zip' } }));

		await saveArtifactCopy(`@root/c1/${KEY}/big.zip`, 'big.zip');
		expect(clicked).toEqual([{ download: 'big.zip', href: 'blob:x1' }]);
		expect(open).not.toHaveBeenCalled();
		expect(calls[0].token).toBe('tok');
		await vi.advanceTimersByTimeAsync(1500);
		expect(revoked).toEqual(['blob:x1']);
	});

	it('does not leave the stub on the real URL class', () => {
		expect(URL.createObjectURL).not.toBe(undefined); // jsdom-free node has its own; the stub's address is not it
		expect(URL.createObjectURL(new Blob(['x']))).not.toBe('blob:x1');
	});

	it('a file that cannot be read is an error to show, never a silent nothing', async () => {
		const { saveArtifactCopy } = await import('#lib/services/home.service.ts');

		stub(() => new Response('{}', { status: 404 }));
		await expect(saveArtifactCopy(`@root/c1/${KEY}/gone.zip`, 'gone.zip')).rejects.toThrow('could not be read');
	});
});

describe('finding the row of an open tab', () => {
	it('finds the file in its own folder, one level, noise included', async () => {
		stub((url) => dirAnswer(url.searchParams.get('path') ?? '', [entry('a.md', 'file', 'document', 'docs/a.md')]));

		const { locateAnyFile } = await import('#lib/services/chat-roots.service.ts');
		const row = await locateAnyFile(`@root/c1/${KEY}/docs/a.md`);

		expect(row).toMatchObject({ kind: 'document', name: 'a.md', path: `@root/c1/${KEY}/docs/a.md`, rel: 'docs/a.md' });
		expect(calls[0].url.searchParams.get('path')).toBe('docs');
		expect(calls[0].url.searchParams.has('hidden')).toBe(false);
	});

	it('says null for a file that is gone while its folder is still attached', async () => {
		stub((url) => (url.searchParams.get('path') === '' ? dirAnswer('', []) : new Response('{}', { status: 404 })));

		const { locateAnyFile } = await import('#lib/services/chat-roots.service.ts');

		expect(await locateAnyFile(`@root/c1/${KEY}/docs/a.md`)).toBeNull();
		expect(await locateAnyFile(`@root/c1/${KEY}/zzz.md`)).toBeNull();
	});

	it('says "detached" when the folder is not attached any more (a stale key), for a file at the top and for a deeper one', async () => {
		stub(() => new Response('{"error":"No such folder."}', { status: 404 }));

		const { locateAnyFile } = await import('#lib/services/chat-roots.service.ts');

		expect(await locateAnyFile(`@root/c1/${OTHER}/a.md`)).toBe('detached');
		expect(await locateAnyFile(`@root/c1/${OTHER}/docs/a.md`)).toBe('detached');
	});

	it('says undefined (Retry) when the store does not answer, and a made-up id is simply not found', async () => {
		stub(() => new Response('{}', { status: 500 }));

		const { locateAnyFile } = await import('#lib/services/chat-roots.service.ts');

		expect(await locateAnyFile(`@root/c1/${KEY}/a.md`)).toBeUndefined();
		expect(await locateAnyFile('@root/c1/nokey/a.md')).toBeNull();
		expect(calls).toHaveLength(1);
	});

	it('a chat file id still goes to the chat folder route', async () => {
		stub((url) => dirAnswer(url.searchParams.get('path') ?? '', []));

		const { locateAnyFile } = await import('#lib/services/chat-roots.service.ts');

		await locateAnyFile('@chat/c1/work/a.md');
		expect(calls[0].url.pathname).toBe('/api/artifacts/dir');
	});
});

describe('every type an attached folder holds opens in the viewer the chat\'s own files use', () => {
	const cases: [string, string, string, string][] = [
		['report.md', 'document', 'text', 'markdown'],
		['photo.png', 'image', 'image', 'image'],
		['paper.pdf', 'document', 'pdf', 'PDF'],
		['main.py', 'code', 'text', 'code'],
		['table.csv', 'data', 'text', 'csv'],
		['data.json', 'data', 'text', 'json'],
		['letter.docx', 'document', 'docx', 'Word'],
		['blob.bin', 'other', 'text', 'unknown binary (the text view says it cannot read it)']
	];

	for (const [name, type, viewer, label] of cases) {
		it(`${label}: ${name} resolves to the ${viewer} viewer, read through the token route`, async () => {
			stub((url) => (url.pathname === '/api/artifacts/rootdir' ? dirAnswer('', [entry(name, 'file', type, name)]) : new Response('bytes')));

			const { locateAnyFile } = await import('#lib/services/chat-roots.service.ts');
			const { viewerOf } = await import('#lib/utils/file-viewer-kind.ts');
			const { fetchArtifact } = await import('#lib/services/home.service.ts');
			const id = `@root/c1/${KEY}/${name}`;
			const row = await locateAnyFile(id);

			expect(row === null || row === undefined || row === 'detached').toBe(false);

			if (row === null || row === undefined || row === 'detached') return;

			expect(viewerOf(row)).toBe(viewer);

			// the same file as a chat's own file gets the same viewer
			expect(viewerOf({ kind: type, name })).toBe(viewer);
			await fetchArtifact(row.path, AbortSignal.timeout(1000));
			expect(calls.at(-1)?.url.pathname).toBe('/api/artifacts/rootfile');
			expect(calls.at(-1)?.token).toBe('tok');
		});
	}
});
