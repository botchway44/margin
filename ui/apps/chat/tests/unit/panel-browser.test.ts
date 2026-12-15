// The panel's view of the desktop app's browser pages (docs/plans/panel-tabs.md 3, stores/panel-browser.svelte.ts): a list is taken only for the chat on screen, a list that the person's own
// action overtook is dropped, and a blank page is made only from a list that was really read and was empty.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Store = (typeof import('#lib/stores/panel-browser.svelte.ts'))['panelBrowser'];

interface Reply {
	ok: boolean;
	chat?: string | null;
	tabs?: { tab: number; title: string; url: string }[];
	active?: number | null;
}

let calls: string[] = [];
let answer: (action: string) => Promise<Reply | { ok: boolean }>;

async function fresh(): Promise<Store> {
	vi.resetModules();

	return (await import('#lib/stores/panel-browser.svelte.ts')).panelBrowser;
}

beforeEach(() => {
	calls = [];
	answer = async () => ({ ok: true });
	vi.stubGlobal('window', { desktop: { browser: { run: (action: string) => (calls.push(action), answer(action)) } } });
});
afterEach(() => vi.unstubAllGlobals());

const list = (chat: string | null, ...tabs: number[]): Reply => ({ active: tabs.at(-1) ?? null, chat, ok: true, tabs: tabs.map((tab) => ({ tab, title: `t${tab}`, url: `https://example.test/${tab}` })) });

describe('reading the desktop app\'s pages', () => {
	it('takes a list for the chat on screen', async () => {
		const store = await fresh();
		const heard: number[][] = [];

		store.reset('A');
		store.listen((tabs) => heard.push(tabs.map((t) => t.tab)));
		answer = async () => list('A', 1, 2);

		expect(await store.refresh()).toBe(true);
		expect(heard).toEqual([[1, 2]]);
		expect(store.active).toBe(2);
		expect(store.loaded).toBe(true);
	});

	it('drops a list that is for another chat (read while the chat was changing)', async () => {
		const store = await fresh();

		store.reset('A');
		answer = async () => list('B', 7);

		expect(await store.refresh()).toBe(false);
		expect(store.tabs).toEqual([]);
		expect(store.loaded).toBe(false);
	});

	it('a page that is no chat (new-chat or Home) takes whatever chat the desktop app has open, and an older desktop app that does not say is trusted', async () => {
		const store = await fresh();

		store.reset(null);
		answer = async () => list('X', 3);

		expect(await store.refresh()).toBe(true);

		store.reset('A');
		answer = async () => ({ active: 4, ok: true, tabs: [{ tab: 4, title: '', url: 'https://example.test' }] });

		expect(await store.refresh()).toBe(true);
	});

	it('drops an answer that was asked for before something the person did (it would say the old state)', async () => {
		const store = await fresh();

		let release: (r: Reply) => void = () => undefined;

		store.reset('A');
		answer = (action) => (action === 'tabs' ? new Promise<Reply>((r) => (release = r)) : Promise.resolve({ ok: true }));

		const slow = store.refresh();

		answer = async (action) => (action === 'tabs' ? list('A', 5) : { ok: true });
		await store.show(5); // the person picked a tab: the slow read, asked before, is now old
		release(list('A', 1));

		expect(await slow).toBe(false);
		expect(store.tabs.map((t) => t.tab)).toEqual([5]);
	});

	it('forgets what it read when another chat comes on screen', async () => {
		const store = await fresh();

		store.reset('A');
		answer = async () => list('A', 1);
		await store.refresh();
		store.reset('B');

		expect([store.tabs, store.active, store.loaded]).toEqual([[], null, false]);
	});
});

describe('making a blank page on a guess', () => {
	it('is never done from a list that could not be read', async () => {
		const store = await fresh();

		store.reset('A');
		answer = async () => ({ error: 'no', ok: false });
		await store.ensure();

		expect(calls).not.toContain('open');
	});

	it('is never done from a list for another chat', async () => {
		const store = await fresh();

		store.reset('A');
		answer = async () => list('B');
		await store.ensure();

		expect(calls).not.toContain('open');
	});

	it('is done when the list was read and is empty, once, and asks for the cursor in the address box', async () => {
		const store = await fresh();

		store.reset('A');
		answer = async (action) => (action === 'tabs' ? list('A') : { ok: true });
		await store.ensure();

		expect(calls.filter((c) => c === 'open')).toHaveLength(1);
		expect(store.focusAddress).toBe(true);
	});

	it('is not done when the agent already opened a page', async () => {
		const store = await fresh();

		store.reset('A');
		answer = async () => list('A', 9);
		await store.ensure();

		expect(calls).not.toContain('open');
	});
});
