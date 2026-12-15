// The side panel keeps its state per chat (docs/plans/per-chat-panel.md): the chat left is saved, the chat arrived at is shown as it was, a new chat is
// clean, the first message of a new chat takes its panel along, the width is one for all, and the two old global keys are removed.
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/chat-form.constants.ts';
import type { ScheduledRunRef } from '#lib/types/database.d.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Store = (typeof import('#lib/stores/side-panel.svelte.ts'))['sidePanel'];
type Storage = (typeof import('#lib/services/app-storage.ts'))['appStorage'];

// the store and the settings it reads are loaded again for each test (the store reads its records when it is made)
let appStorage: Storage;

async function fresh(seed?: Record<string, string>): Promise<Store> {
	vi.resetModules();
	appStorage = (await import('#lib/services/app-storage.ts')).appStorage;
	appStorage.resetForTests();

	for (const [k, v] of Object.entries(seed ?? {})) appStorage.setItem(k, v);

	return (await import('#lib/stores/side-panel.svelte.ts')).sidePanel;
}

const picture = (chat: string) => ({ kind: 'image' as const, chat, name: 'p.png', url: 'data:image/png;base64,AA==' });

describe('the side panel is per chat', () => {
	beforeEach(() => vi.stubGlobal('window', { innerWidth: 1440, addEventListener: () => undefined }));
	afterEach(() => vi.unstubAllGlobals());

	it('saves the chat left and restores it when you come back, while a new chat is clean', async () => {
		const panel = await fresh();

		panel.showingChat('A');
		panel.show('files', '/work/a.pdf');
		panel.setPage(7);
		panel.showingChat('B');

		expect([panel.isOpen, panel.tab, panel.file, panel.page]).toEqual([false, 'files', null, null]);

		panel.show('logs');
		panel.showingChat('A');

		expect([panel.isOpen, panel.tab, panel.file, panel.page]).toEqual([true, 'files', '/work/a.pdf', 7]);

		panel.showingChat('B');

		expect([panel.isOpen, panel.tab]).toEqual([true, 'logs']);
	});

	it('a chat the panel was closed in is closed when it comes back', async () => {
		const panel = await fresh();

		panel.showingChat('A');
		panel.show('browser');
		panel.close();
		panel.showingChat('B');
		panel.showingChat('A');

		expect([panel.isOpen, panel.tab]).toEqual([false, 'browser']);
	});

	it('a picture is per chat, in memory, and never written to the settings file', async () => {
		const panel = await fresh();

		panel.showingChat('A');
		panel.openDoc(picture('A'));
		panel.showingChat('B');

		expect(panel.doc).toBeNull();

		panel.showingChat('A');

		expect(panel.doc?.chat).toBe('A');
		expect(appStorage.getItem('Margin.panelByChat') ?? '').not.toContain('data:image');
	});

	it('after a restart a chat whose panel was open opens it again, with its file and page; the picture is gone', async () => {
		const first = await fresh();

		first.showingChat('A');
		first.show('files', '/work/a.pdf');
		first.setPage(3);

		const saved = appStorage.getItem('Margin.panelByChat') ?? '';
		const second = await fresh({ 'Margin.panelByChat': saved });

		second.showingChat('A');

		expect([second.isOpen, second.tab, second.file, second.page, second.doc]).toEqual([true, 'files', '/work/a.pdf', 3, null]);

		second.showingChat('never-seen');

		expect([second.isOpen, second.file]).toEqual([false, null]);
	});

	it('the first message of a new chat takes the panel (and the picture) to the chat that is made', async () => {
		const panel = await fresh();

		panel.showingChat(NEW_CHAT_DRAFT_KEY);
		panel.show('browser');
		panel.openDoc(picture(NEW_CHAT_DRAFT_KEY));
		panel.draftSending();
		panel.draftBecame('new-id');
		panel.showingChat('new-id'); // the page moves to it: nothing changes
		panel.showingChat('A');
		panel.showingChat('new-id');

		expect([panel.isOpen, panel.doc?.chat]).toEqual([true, 'new-id']);

		panel.showingChat(NEW_CHAT_DRAFT_KEY);

		expect([panel.isOpen, panel.doc]).toEqual([false, null]);
		expect(appStorage.getItem('Margin.panelByChat')).not.toContain(NEW_CHAT_DRAFT_KEY);
	});

	it('a new-chat page that sent nothing keeps its panel for when you come back, but a restart does not', async () => {
		const panel = await fresh();

		panel.showingChat(NEW_CHAT_DRAFT_KEY);
		panel.show('tasks');
		panel.showingChat('A');
		panel.showingChat(NEW_CHAT_DRAFT_KEY);

		expect(panel.tab).toBe('tasks');
		expect(appStorage.getItem('Margin.panelByChat')).not.toContain('tasks');
	});

	it('removes the two old global keys at the first start and does not copy them to any chat', async () => {
		const panel = await fresh({ 'Margin.sidePanelOpen': '1', 'Margin.sidePanelTab': 'logs' });

		expect(appStorage.getItem('Margin.sidePanelOpen')).toBeNull();
		expect(appStorage.getItem('Margin.sidePanelTab')).toBeNull();

		panel.showingChat('A');

		expect([panel.isOpen, panel.tab]).toEqual([false, 'files']);
	});

	it('leaves the width the same for every chat', async () => {
		const panel = await fresh({ 'Margin.sidePanelWidth': '500' });

		panel.showingChat('A');
		panel.show('files');
		panel.resize(600);
		panel.saveWidth();
		panel.showingChat('B');

		expect(panel.width).toBe(600);
		expect(appStorage.getItem('Margin.sidePanelWidth')).toBe('600');
	});

	it('a run chat shows Runs only on itself and its saved tab is the one before; another chat never gets it', async () => {
		const panel = await fresh();
		const ref: ScheduledRunRef = { at: 0, job: 'j', manual: false, run: 'r', status: 'ok' };

		panel.showingChat('A');
		panel.show('logs');
		panel.showingChat('R');
		panel.setRun(ref);
		panel.show('runs');
		panel.showingChat('A');
		panel.setRun(null);

		expect(panel.tab).toBe('logs');

		panel.showingChat('R');
		panel.setRun(ref);

		expect(panel.tab).toBe('runs');
		expect(appStorage.getItem('Margin.panelByChat')).not.toContain('runs');
	});

	it('forgets a deleted chat, and does not write it again when the page leaves it', async () => {
		const panel = await fresh();

		panel.showingChat('A');
		panel.show('logs');
		panel.forget('A');
		panel.showingChat('B');

		expect(appStorage.getItem('Margin.panelByChat') ?? '').not.toContain('"A"');
	});

	it('keeps a text file scroll only for that file', async () => {
		const panel = await fresh();

		panel.showingChat('A');
		panel.show('files', '/work/a.txt');
		panel.setScroll(340);
		panel.show('files', '/work/b.txt');

		expect(panel.scroll).toBeNull();
	});

	it('tells the desktop browser when a new chat is made (adoptDraft) and when a chat is deleted (forgetChat), and only then', async () => {
		const run = vi.fn(() => Promise.resolve({ ok: true }));

		vi.stubGlobal('window', { innerWidth: 1440, addEventListener: () => undefined, desktop: { browser: { run } } });
		const panel = await fresh();

		panel.showingChat(NEW_CHAT_DRAFT_KEY);
		panel.draftBecame('made'); // no first message was sent from the page: nothing moves
		expect(run).not.toHaveBeenCalled();

		panel.draftSending();
		panel.draftBecame('made');
		expect(run).toHaveBeenCalledWith('adoptDraft', { chat: 'made' });

		panel.forget('made');
		expect(run).toHaveBeenLastCalledWith('forgetChat', { chat: 'made' });
		expect(run).toHaveBeenCalledTimes(2);
	});

	it('show(browser) never makes a page (the agent just opened one), the Option+Cmd+2 key makes one only when the desktop app has none', async () => {
		const seen: string[] = [];
		const run = vi.fn((action: string) => {
			seen.push(action);

			return Promise.resolve(action === 'tabs' ? { active: null, chat: 'A', ok: true, tabs: [] } : { ok: true });
		});

		vi.stubGlobal('window', { innerWidth: 1440, addEventListener: () => undefined, desktop: { browser: { run } } });
		const panel = await fresh();

		panel.showingChat('A');
		panel.show('browser');
		await new Promise((r) => setTimeout(r, 20));

		expect(seen).not.toContain('open');

		panel.browserTab();
		await new Promise((r) => setTimeout(r, 20));

		expect(seen.filter((a) => a === 'open')).toHaveLength(1);
	});

	/** a store with a fake desktop browser for chat A: `pages.now` is what it answers to `tabs`, `failOpen` makes it refuse a new page; every call is in `seen` */
	async function withDesktop(seed?: Record<string, string>) {
		const seen: string[] = [];
		const pages = { failOpen: false, now: [] as number[] };
		const run = vi.fn((action: string, args: Record<string, unknown> = {}) => {
			seen.push(`${action}${args.tab === undefined ? '' : `:${String(args.tab)}`}`);

			if (action === 'tabs') return Promise.resolve({ active: pages.now.at(-1) ?? null, chat: 'A', ok: true, tabs: pages.now.map((tab) => ({ tab, title: '', url: 'https://example.test' })) });

			return Promise.resolve(action === 'open' && pages.failOpen ? { error: 'no', ok: false } : { ok: true });
		});

		vi.stubGlobal('window', { innerWidth: 1440, addEventListener: () => undefined, desktop: { browser: { run } } });

		const panel = await fresh(seed);
		const browser = (await import('#lib/stores/panel-browser.svelte.ts')).panelBrowser;

		return { browser, pages, panel, seen };
	}
	const settle = () => new Promise((r) => setTimeout(r, 20));

	it('a browser tab that was asked for and never came is not waited for: a page the agent opens later does not pull the person off the file on screen', async () => {
		const { browser, pages, panel } = await withDesktop();

		panel.showingChat('A');
		panel.show('browser'); // the desktop app has no page: nothing to show
		await settle();
		panel.show('files', '/work/a.txt');
		pages.now = [9]; // the agent opens a page later
		await browser.refresh();

		expect(panel.file).toBe('/work/a.txt');
		expect(panel.items.map((i) => i.id)).toEqual(['file:/work/a.txt', 'b9']);
	});

	it('a failed + (the desktop app refused the page) does not leave a browser tab waited for either', async () => {
		const { browser, pages, panel } = await withDesktop();

		pages.failOpen = true;
		panel.showingChat('A');
		panel.newBrowserTab();
		await settle();
		panel.show('tasks');
		pages.now = [3];
		await browser.refresh();

		expect(panel.activeId).toBe('view:tasks');
	});

	it('picking, opening or closing a tab ends the wait for a browser tab too', async () => {
		const { browser, pages, panel } = await withDesktop();

		panel.showingChat('A');
		panel.show('browser');
		panel.show('logs'); // show() on a view
		pages.now = [3];
		await browser.refresh();

		expect(panel.activeId).toBe('view:logs');
	});

	it('closing a browser place kept from before a restart closes that page on the desktop app (the k-th place is the k-th page)', async () => {
		const saved = JSON.stringify({ chats: [{ active: 1, key: 'A', open: true, tabs: [{ kind: 'view', view: 'logs' }, { kind: 'browser' }, { kind: 'browser' }] }] });
		const { browser, panel, seen } = await withDesktop({ 'Margin.panelByChat': saved });

		panel.showingChat('A');
		browser.tabs = [{ tab: 31, title: '', url: 'https://example.test/1' }, { tab: 32, title: '', url: 'https://example.test/2' }];
		panel.closeTab('pending-2');

		expect(seen).toContain('close:32');
	});

	it('the hidden browser belongs to the tab and chat it was chosen on: another tab or chat shows the live page again', async () => {
		const panel = await fresh();

		panel.showingChat('A');
		panel.show('tasks');
		panel.hiddenBrowser = true;
		panel.show('logs');

		expect(panel.hiddenBrowser).toBe(false);

		panel.hiddenBrowser = true;
		panel.showingChat('B');

		expect(panel.hiddenBrowser).toBe(false);
	});

	it('opening the panel is kept for the chat', async () => {
		const panel = await fresh();

		panel.showingChat('A');
		panel.open();
		panel.showingChat('B');
		panel.showingChat('A');

		expect(panel.isOpen).toBe(true);
	});
});

