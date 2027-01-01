// The Files browser's state (utils/files-browser.svelte.ts): which chat, which folder, the switch, and the last answer. The chat is captured once per read, so an answer for
// another chat, another folder, another switch setting or an older read is dropped; a folder that is gone falls back to the nearest one above that exists; "Show hidden" is off
// for every chat that comes on screen; and the folder is handed to the side panel to keep.
import type { FilesBrowser as Browser } from '#lib/utils/files-browser.svelte.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Held {
	chat: string;
	path: string;
	hidden: string;
	release: (response: Response) => void;
}

let held: Held[] = [];
let calls: string[] = [];

function dirBody(chat: string, path: string, names: string[], over: object = {}): Response {
	const entries = names.map((n) => ({ kind: n.endsWith('/') ? 'dir' : 'file', modified: 1, name: n.replace('/', ''), open: `@chat/${chat}/${path}/${n}`, rel: `${path}/${n.replace('/', '')}`, size: 1, type: 'document' }));

	return new Response(JSON.stringify({ chat, entries, hiddenCount: 0, more: 0, path, ...over }));
}

/** the fetch that answers each folder from `tree` (a folder missing from it is a 404), or holds the answer until released */
function stubStore(tree: Record<string, string[]>, hold = false): void {
	vi.stubGlobal('fetch', (input: string) => {
		const url = new URL(input);

		if (url.pathname === '/api/prefs') return Promise.resolve(new Response(JSON.stringify({ items: {} })));

		const [chat, path, hidden] = ['chat', 'path', 'hidden'].map((k) => url.searchParams.get(k) ?? '');

		calls.push(`${chat}|${path}|${hidden}`);

		const names = tree[`${chat}:${path}`];
		const respond = () => (names === undefined ? new Response('{}', { status: 404 }) : dirBody(chat, path, names, { hiddenCount: hidden === '1' ? 0 : 2 }));

		return hold ? new Promise<Response>((resolve) => held.push({ chat, hidden, path, release: (r) => resolve(r) })) : Promise.resolve(respond());
	});
}

async function make(): Promise<Browser> {
	const { FilesBrowser } = await import('#lib/utils/files-browser.svelte.ts');

	return new FilesBrowser();
}

/** a few turns of the event loop: every answer that was released has been handled (and a wrongly shown one is on screen) */
const settle = async (): Promise<void> => {
	for (let n = 0; n < 5; n++) await new Promise<void>((resolve) => setTimeout(resolve, 5));
};

beforeEach(() => {
	held = [];
	calls = [];
});

afterEach(() => vi.unstubAllGlobals());

describe('the folder browser state', () => {
	it('reads nothing until the remembered folder was taken back, then reads exactly that folder', async () => {
		stubStore({ 'c1:work': ['a.md'], 'c1:work/charts': ['b.png'] });

		const b = await make();

		b.setChat('c1');
		await b.load();
		expect(calls).toEqual([]); // no flash of the top while the saved folder is still to come
		b.restore('work/charts');
		await vi.waitFor(() => expect(b.dir?.entries.map((e) => e.name)).toEqual(['b.png']));
		expect(calls).toEqual(['c1|work/charts|0']);
	});

	it('shows the top when the remembered folder is one the store would refuse', async () => {
		stubStore({ 'c1:work': ['a.md'] });

		const b = await make();

		b.setChat('c1');
		b.restore('work/../../etc');
		await vi.waitFor(() => expect(b.dir?.path).toBe('work'));
		expect(b.path).toBe('work');
	});

	it('goes into a folder and up, tells the side panel, and puts the focus on the folder just left', async () => {
		stubStore({ 'c1:work': ['charts/'], 'c1:work/charts': ['b.png'] });

		const b = await make();
		const moves: string[] = [];

		b.onmove = (chat, path) => moves.push(`${chat}:${path}`);
		b.setChat('c1');
		b.restore(null);
		await vi.waitFor(() => expect(b.dir).not.toBeNull());
		b.go('work/charts');
		expect(b.dir).toBeNull(); // the old rows are not shown under the new path
		await vi.waitFor(() => expect(b.dir?.path).toBe('work/charts'));
		b.up();
		expect(b.path).toBe('work');
		expect(b.refocus).toEqual({ rel: 'work/charts' });
		await vi.waitFor(() => expect(b.dir?.path).toBe('work'));
		b.up(); // already at the top: nothing happens
		expect(moves).toEqual(['c1:work/charts', 'c1:work']);
	});

	it('refuses to go to a path the store would refuse', async () => {
		stubStore({ 'c1:work': [] });

		const b = await make();

		b.setChat('c1');
		b.restore(null);
		b.go('work/../x');
		b.go('/etc');
		expect(b.path).toBe('work');
	});

	it('drops the answer of a chat that is no longer on screen', async () => {
		stubStore({}, true);

		const b = await make();

		b.setChat('slow');
		b.restore(null);
		b.setChat('quick');
		b.restore(null);
		held.find((h) => h.chat === 'quick')?.release(dirBody('quick', 'work', ['quick.md']));
		await vi.waitFor(() => expect(b.dir?.entries.map((e) => e.name)).toEqual(['quick.md']));
		held.find((h) => h.chat === 'slow')?.release(dirBody('slow', 'work', ['stale.md']));
		await new Promise((r) => setTimeout(r, 40));
		expect(b.dir?.entries.map((e) => e.name)).toEqual(['quick.md']);
		expect(b.dir?.chat).toBe('quick');
	});

	it('drops an older read of the same folder that answers last, and the answer of a folder the person already left', async () => {
		stubStore({}, true);

		const b = await make();

		b.setChat('c1');
		b.restore(null);
		const poll = b.load(true);

		held[1].release(dirBody('c1', 'work', ['new.md']));
		await poll;
		held[0].release(dirBody('c1', 'work', ['old.md']));
		await new Promise((r) => setTimeout(r, 40));
		expect(b.dir?.entries.map((e) => e.name)).toEqual(['new.md']);

		b.go('work/x');
		b.go('work/y');
		held.find((h) => h.path === 'work/x')?.release(dirBody('c1', 'work/x', ['from-x.md']));
		await new Promise((r) => setTimeout(r, 40));
		expect(b.dir).toBeNull(); // x answered after the person was already in y
		held.find((h) => h.path === 'work/y')?.release(dirBody('c1', 'work/y', ['from-y.md']));
		await vi.waitFor(() => expect(b.dir?.entries.map((e) => e.name)).toEqual(['from-y.md']));
	});

	it('asks with the switch the answer is for, and drops an answer made for the other setting', async () => {
		stubStore({}, true);

		const b = await make();

		b.setChat('c1');
		b.restore(null);
		b.toggleHidden();
		expect(held.map((h) => h.hidden)).toEqual(['0', '1']);
		held[1].release(dirBody('c1', 'work', ['with-hidden.md']));
		await vi.waitFor(() => expect(b.dir?.entries.map((e) => e.name)).toEqual(['with-hidden.md']));
		held[0].release(dirBody('c1', 'work', ['plain.md'], { hiddenCount: 2 }));
		await new Promise((r) => setTimeout(r, 40));
		expect(b.dir?.entries.map((e) => e.name)).toEqual(['with-hidden.md']);
	});

	it('remembers how many were hidden so the switch can still say (N) while they are shown, and turns off for the next chat', async () => {
		stubStore({ 'c1:work': ['a.md'], 'c2:work': ['b.md'] });

		const b = await make();

		b.setChat('c1');
		b.restore(null);
		await vi.waitFor(() => expect(b.hiddenSeen).toEqual({ count: 2, path: 'work' }));
		b.toggleHidden();
		await vi.waitFor(() => expect(calls.at(-1)).toBe('c1|work|1'));
		await vi.waitFor(() => expect(b.dir?.hiddenCount).toBe(0));
		expect(b.hiddenSeen?.count).toBe(2);
		b.setChat('c2');
		expect(b.hidden).toBe(false);
		expect(b.hiddenSeen).toBeNull();
		expect(b.dir).toBeNull();
	});

	it('falls back to the nearest folder above that exists, and says so', async () => {
		stubStore({ 'c1:work': ['a.md'] });

		const b = await make();
		const moves: string[] = [];

		b.onmove = (_chat, path) => moves.push(path);
		b.setChat('c1');
		b.restore('work/charts/2026');
		await vi.waitFor(() => expect(b.dir?.path).toBe('work'));
		expect(b.path).toBe('work');
		expect(b.gone).toBe(true);
		expect(moves.at(-1)).toBe('work'); // the saved folder is the one that exists now
		expect(calls).toEqual(['c1|work/charts/2026|0', 'c1|work/charts|0', 'c1|work|0']);
		b.go('work');
		expect(b.gone).toBe(false);
	});

	it('says failed when the store cannot be reached and nothing is shown, and keeps the rows it has when only a quiet read fails', async () => {
		stubStore({ 'c1:work': ['a.md'] });

		const b = await make();

		b.setChat('c1');
		b.restore(null);
		await vi.waitFor(() => expect(b.dir).not.toBeNull());
		vi.stubGlobal('fetch', () => Promise.reject(new Error('down')));
		await b.load(true);
		expect(b.failed).toBe(false);
		expect(b.dir?.entries).toHaveLength(1);
		b.go('work/x');
		await vi.waitFor(() => expect(b.failed).toBe(true));
	});

	it('puts the focus back on Earlier files (rel "") when going up from it, not on the first row', async () => {
		stubStore({ 'c1:': ['old.md'], 'c1:work': ['a.md'] });

		const b = await make();

		b.setChat('c1');
		b.restore('');
		await vi.waitFor(() => expect(b.dir?.path).toBe(''));
		b.up();
		expect(b.refocus).toEqual({ rel: '' });
		expect(b.refocus).not.toEqual({ rel: null });
	});

	it('a quiet read that finds the folder gone never asks for the focus (the person may be typing elsewhere)', async () => {
		stubStore({ 'c1:work': ['a.md'], 'c1:work/x': ['b.md'] });

		const b = await make();

		b.setChat('c1');
		b.restore('work/x');
		await vi.waitFor(() => expect(b.dir?.path).toBe('work/x'));
		stubStore({ 'c1:work': ['a.md'] });
		await b.load(true);
		expect(b.gone).toBe(true);
		expect(b.path).toBe('work');
		expect(b.refocus).toBeNull();
	});

	it('takes the top, with the gone line, for a remembered path the client refuses (and forgets it)', async () => {
		stubStore({ 'c1:work': ['a.md'] });

		const b = await make();
		const moves: string[] = [];

		b.onmove = (_c, path) => moves.push(path);
		b.setChat('c1');
		b.restore('work/.ssh');
		await vi.waitFor(() => expect(b.dir?.path).toBe('work'));
		expect(b.gone).toBe(true);
		expect(moves).toEqual(['work']);
		expect(calls).toEqual(['c1|work|0']); // the refused path was never sent
	});

	it('takes the top, with the gone line, when the store answers 400 for a restored path', async () => {
		vi.stubGlobal('fetch', (input: string) => {
			const url = new URL(input);

			if (url.pathname === '/api/prefs') return Promise.resolve(new Response(JSON.stringify({ items: {} })));

			const path = url.searchParams.get('path') ?? '';

			calls.push(path);

			return Promise.resolve(path === 'work' ? dirBody('c1', 'work', ['a.md']) : new Response('{"error":"That is not a folder of this chat."}', { status: 400 }));
		});

		const b = await make();

		b.setChat('c1');
		b.restore('work/a/b/c');
		await vi.waitFor(() => expect(b.dir?.path).toBe('work'));
		expect(b.gone).toBe(true);
		expect(b.failed).toBe(false);
		expect(calls).toEqual(['work/a/b/c', 'work']); // straight to the top, not one level at a time
	});

	it('puts the switch back and says so when the read for the new setting fails', async () => {
		stubStore({ 'c1:work': ['a.md'] });

		const b = await make();

		b.setChat('c1');
		b.restore(null);
		await vi.waitFor(() => expect(b.dir).not.toBeNull());
		vi.stubGlobal('fetch', () => Promise.reject(new Error('down')));
		await b.toggleHidden();
		expect(b.hidden).toBe(false);
		expect(b.switchFailed).toBe(true);
		expect(b.dir?.entries).toHaveLength(1);
		stubStore({ 'c1:work': ['a.md'] });
		await b.toggleHidden();
		expect(b.hidden).toBe(true);
		expect(b.switchFailed).toBe(false);
	});

	it('has nothing to read on the new-chat page', async () => {
		stubStore({});

		const b = await make();

		b.setChat(null);
		b.setChat('c1');
		b.setChat(null);
		await b.load();
		expect(calls).toEqual([]);
		expect(b.restored).toBe(true);
	});
});

describe('the browser inside the folders of a chat (C-497)', () => {
	const KEY = 'a1b2c3d4e5f60718';
	const GONE = '0123456789abcdef';

	let rootCalls: string[] = [];
	let tree: Record<string, string[]> = {};

	function stubRoots(): void {
		rootCalls = [];
		vi.stubGlobal('fetch', (input: string) => {
			const url = new URL(input);

			if (url.pathname === '/api/ui-token') return Promise.resolve(new Response(JSON.stringify({ token: 't' })));

			if (url.pathname === '/api/prefs') return Promise.resolve(new Response(JSON.stringify({ items: {} })));

			const root = url.searchParams.get('root') ?? '';
			const path = url.searchParams.get('path') ?? '';

			rootCalls.push(`${url.pathname.split('/').pop()}|${root}|${path}`);

			if (url.pathname === '/api/artifacts/roots') return Promise.resolve(new Response(JSON.stringify({ leftOut: { count: 0, reasons: [] }, roots: [{ key: 'chat', label: 'Made in this chat', own: true }, { key: KEY, label: 'Papers', path: '~/Papers' }] })));

			if (url.pathname !== '/api/artifacts/rootdir') return Promise.resolve(dirBody('c1', path, ['a.md']));

			const names = root === KEY ? tree[path] : undefined;

			return Promise.resolve(names === undefined ? new Response('{}', { status: 404 }) : dirBody('c1', path, names));
		});
	}

	async function ready(saved: string | null = null): Promise<{ b: Browser; moves: string[] }> {
		stubRoots();

		const b = await make();
		const moves: string[] = [];

		b.onmove = (_c, p) => moves.push(p);
		b.setChat('c1');
		b.restore(saved);
		await vi.waitFor(() => expect(b.dir !== null || b.roots !== null || b.detached).toBe(true));

		return { b, moves };
	}

	it('lists the folders on the home screen, and goes into one at its top, one level at a time', async () => {
		tree = { '': ['docs/', 'a.md'], docs: ['b.md'] };

		const { b, moves } = await ready();

		b.goHome();
		await vi.waitFor(() => expect(b.roots?.roots.map((r) => r.key)).toEqual(['chat', KEY]));
		b.enterRoot(KEY);
		await vi.waitFor(() => expect(b.dir?.entries.map((e) => e.name)).toEqual(['docs', 'a.md']));
		expect(b.root).toBe(KEY);
		b.go('docs');
		await vi.waitFor(() => expect(b.dir?.entries.map((e) => e.name)).toEqual(['b.md']));
		expect(moves).toEqual(['@home', `@root/${KEY}`, `@root/${KEY}/docs`]);
		expect(rootCalls.at(-1)).toBe(`rootdir|${KEY}|docs`);
		b.up();
		await vi.waitFor(() => expect(b.dir?.entries).toHaveLength(2));
		b.up(); // from the top of the folder, back to the list
		await vi.waitFor(() => expect(b.root).toBe('home'));
		await vi.waitFor(() => expect(b.roots).not.toBeNull());
	});

	it('goes into a dot folder (.git, .github) and reads it, and takes back a place inside one', async () => {
		tree = { '': ['.git/', '.env'], '.git': ['HEAD'], '.github': ['ci.yml'], 'docs/.github': ['x.md'] };

		const { b, moves } = await ready();

		b.enterRoot(KEY);
		await vi.waitFor(() => expect(b.dir?.entries.map((e) => e.name)).toEqual(['.git', '.env']));
		b.go('.git');
		await vi.waitFor(() => expect(b.dir?.entries.map((e) => e.name)).toEqual(['HEAD']));
		expect(b.path).toBe('.git');
		expect(rootCalls.at(-1)).toBe(`rootdir|${KEY}|.git`);
		b.go('docs/.github');
		await vi.waitFor(() => expect(b.dir?.entries.map((e) => e.name)).toEqual(['x.md']));
		expect(moves.at(-1)).toBe(`@root/${KEY}/docs/.github`);

		const again = await ready(`@root/${KEY}/.github`);

		await vi.waitFor(() => expect(again.b.dir?.entries.map((e) => e.name)).toEqual(['ci.yml']));
		expect(again.b.path).toBe('.github');
		b.go('.versions'); // the store's own history folder is still refused
		expect(b.path).toBe('docs/.github');
	});

	it('takes back an attached folder the chat was left in, and reads exactly it', async () => {
		tree = { docs: ['b.md'] };

		const { b } = await ready(`@root/${KEY}/docs`);

		expect(b.root).toBe(KEY);
		expect(b.dir?.entries.map((e) => e.name)).toEqual(['b.md']);
		expect(rootCalls).toEqual([`rootdir|${KEY}|docs`]);
	});

	it('never sends a path or key the store would refuse: a hostile record goes to "Made in this chat" with the gone line', async () => {
		tree = {};

		const { b } = await ready(`@root/${KEY}/../x`);

		expect(b.root).toBe('chat');
		expect(b.gone).toBe(true);
		expect(rootCalls.some((c) => c.includes('..'))).toBe(false);
	});

	it('a chat folder whose top piece starts with @ is kept and read back as a chat folder, never as home or a root', async () => {
		tree = {};

		const { b, moves } = await ready();

		b.go('@home');
		b.go(`@root/${KEY}`);
		expect(moves).toEqual(['@here/@home', `@here/@root/${KEY}`]);

		const again = await ready(moves[1]);

		expect(again.b.root).toBe('chat');
		expect(again.b.path).toBe(`@root/${KEY}`);
	});

	it('a folder deeper in an attached folder that is gone falls back to the nearest one above, with the line', async () => {
		tree = { '': ['a.md'], docs: ['b.md'] };

		const { b } = await ready(`@root/${KEY}/docs/gone/deeper`);

		await vi.waitFor(() => expect(b.dir?.path).toBe('docs'));
		expect(b.gone).toBe(true);
		expect(b.detached).toBe(false);
	});

	it('a folder taken off the project (a stale key, 404 at its top) shows "detached", never a crash and never an error', async () => {
		tree = {};

		stubRoots();

		const b = await make();

		b.setChat('c1');
		b.restore(`@root/${GONE}/docs`);
		await vi.waitFor(() => expect(b.detached).toBe(true));
		expect(b.dir).toBeNull();
		expect(b.failed).toBe(false);
		expect(b.path).toBe('');
		b.goHome();
		await vi.waitFor(() => expect(b.detached).toBe(false)); // the way out works
		await vi.waitFor(() => expect(b.roots).not.toBeNull());
	});

	it('an answer for the folder before is dropped when the person went home meanwhile', async () => {
		tree = { '': ['a.md'] };

		const { b } = await ready();
		const held: ((r: Response) => void)[] = [];

		vi.stubGlobal('fetch', (input: string) => {
			const url = new URL(input);

			if (url.pathname === '/api/ui-token') return Promise.resolve(new Response(JSON.stringify({ token: 't' })));

			if (url.pathname.endsWith('/attachments')) return Promise.resolve(new Response(JSON.stringify({ files: [] }))); // the files dropped into the chat: none, answered at once

			if (url.pathname === '/api/artifacts/roots') return Promise.resolve(new Response(JSON.stringify({ roots: [{ key: 'chat', label: 'Made in this chat' }] })));

			return new Promise<Response>((resolve) => held.push(resolve));
		});
		b.enterRoot(KEY);
		b.goHome();
		await vi.waitFor(() => expect(b.roots).not.toBeNull());
		held[0](dirBody('c1', '', ['late.md']));
		await settle();
		expect(b.dir).toBeNull();
		expect(b.root).toBe('home');
	});

	/** a fetch that answers the list of folders at once and holds every other answer until released */
	function holdRoots(): ((r: Response) => void)[] {
		const waiting: ((r: Response) => void)[] = [];

		vi.stubGlobal('fetch', (input: string) => {
			const url = new URL(input);

			if (url.pathname === '/api/ui-token') return Promise.resolve(new Response(JSON.stringify({ token: 't' })));

			if (url.pathname.endsWith('/attachments')) return Promise.resolve(new Response(JSON.stringify({ files: [] }))); // the files dropped into the chat: none, answered at once

			if (url.pathname === '/api/prefs') return Promise.resolve(new Response(JSON.stringify({ items: {} })));

			return new Promise<Response>((resolve) => waiting.push(resolve));
		});

		return waiting;
	}

	const rootsBody = () => new Response(JSON.stringify({ roots: [{ key: 'chat', label: 'Made in this chat' }, { key: KEY, label: 'Papers' }] }));

	it('the list of folders that comes after another chat came on screen is dropped', async () => {
		const waiting = holdRoots();
		const b = await make();

		b.setChat('c1');
		b.restore(`@home`);
		await vi.waitFor(() => expect(waiting).toHaveLength(1));
		b.setChat('c2');
		waiting[0](rootsBody());
		await settle();
		expect(b.chat).toBe('c2');
		expect(b.roots).toBeNull();
	});

	it('the list of folders of the chat before is dropped even when the chat now on screen is also on its list (only the chat check can tell)', async () => {
		const waiting = holdRoots();
		const b = await make();

		b.setChat('c1');
		b.restore(null, true);
		await vi.waitFor(() => expect(waiting).toHaveLength(1));
		b.setChat('c2');
		b.restore(null, true);
		await vi.waitFor(() => expect(waiting).toHaveLength(2));
		expect(b.root).toBe('home');
		waiting[0](rootsBody()); // c1's answer comes while c2 is on the same screen
		await settle();
		expect(b.chat).toBe('c2');
		expect(b.roots).toBeNull();
		waiting[1](rootsBody());
		await vi.waitFor(() => expect(b.roots).not.toBeNull());
	});

	it('the list of folders that comes after the person went into a folder is dropped (the home branch is not on screen any more)', async () => {
		const waiting = holdRoots();
		const b = await make();

		b.setChat('c1');
		b.restore('@home');
		await vi.waitFor(() => expect(waiting).toHaveLength(1));
		b.enterRoot(KEY);
		waiting[0](rootsBody());
		await settle();
		expect(b.root).toBe(KEY);
		expect(b.roots).toBeNull();
	});

	it('a chat with only files dropped into it opens on the list (they are listed there), and one with none opens on its own folder', async () => {
		const answer = (drops: object[]) =>
			vi.stubGlobal('fetch', (input: string) => {
				const url = new URL(input);

				if (url.pathname === '/api/ui-token') return Promise.resolve(new Response(JSON.stringify({ token: 't' })));

				if (url.pathname === '/api/artifacts/roots') return Promise.resolve(new Response(JSON.stringify({ roots: [{ key: 'chat', label: 'Made in this chat', own: true }] })));

				if (url.pathname.endsWith('/attachments')) return Promise.resolve(new Response(JSON.stringify({ files: drops })));

				return Promise.resolve(dirBody('c1', 'work', []));
			});

		answer([{ index: 0, messageId: 'm1', name: 'a.md', size: 1, type: 'TEXT', when: 1 }]);

		const b = await make();

		b.setChat('c1');
		b.restore(null, true);
		await vi.waitFor(() => expect(b.drops).toHaveLength(1));
		expect(b.root).toBe('home');
		expect(b.hasHome).toBe(true);

		answer([]);

		const c = await make();

		c.setChat('c1');
		c.restore(null, true);
		await vi.waitFor(() => expect(c.root).toBe('chat'));
		expect(c.hasHome).toBe(false);
	});

	it('another chat starts at its own work folder, with no root of the chat before', async () => {
		tree = { '': ['a.md'] };

		const { b } = await ready(`@root/${KEY}`);

		b.setChat('c2');
		expect(b.root).toBe('chat');
		expect(b.roots).toBeNull();
		expect(b.detached).toBe(false);
	});
});
