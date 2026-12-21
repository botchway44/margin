// The Folders view of the Files tab (FilesBrowser.svelte, utils/files-browser.svelte.ts, docs/plans/files-browser.md): rows folders first, going in and up, the path bar at both
// widths, keyboard like Finder, every state (loading, empty, only hidden, error with Retry, the folder is gone), the Show hidden switch, a file opening as a tab, and another chat
// coming on screen showing ITS folder and never the last chat's.
import '../../src/app.css';
import FilesList from '#lib/components/app/side-panel/FilesList.svelte';
import PanelContent from '#lib/components/app/side-panel/PanelContent.svelte';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import { PanelHome } from '#lib/utils/panel-home.svelte.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';

interface Folder {
	names: string[];
	hidden?: number;
	over?: object;
}

let tree: Record<string, Folder> = {};
let asked: string[] = [];
let down = false;

const NOW = Date.now() / 1000;

function body(chat: string, path: string, folder: Folder, hidden: boolean): Response {
	const entries = folder.names.map((n) => {
		const dir = n.endsWith('/');
		const name = dir ? n.slice(0, -1) : n;

		return { kind: dir ? 'dir' : 'file', modified: NOW - 7200, name, open: `@chat/${chat}/${path}/${name}`, rel: `${path}/${name}`, size: 12, type: dir ? 'folder' : 'document' };
	});

	return new Response(JSON.stringify({ chat, entries, hiddenCount: hidden ? 0 : (folder.hidden ?? 0), more: 0, moreAtLeast: false, path, ...folder.over }));
}

beforeEach(() => {
	tree = {};
	asked = [];
	down = false;
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: string) => {
			const url = new URL(input);

			if (url.pathname !== '/api/artifacts/dir') return new Response(JSON.stringify({ files: [], project: null }));

			const [chat, path, hidden] = ['chat', 'path', 'hidden'].map((k) => url.searchParams.get(k) ?? '');

			asked.push(`${chat}|${path}|${hidden}`);

			if (down) return new Response('{}', { status: 500 });

			const folder = tree[`${chat}:${path}`];

			return folder ? body(chat, path, folder, hidden === '1') : new Response('{}', { status: 404 });
		})
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
	sidePanel.closeTab('view:files');
	sidePanel.setFolder(null);
});

/** the panel is showing this chat's Files view, as the page does it */
function show(chat: string): { home: PanelHome; screen: ReturnType<typeof render> } {
	const home = new PanelHome();

	home.browser.view = 'folders';
	sidePanel.showingChat(chat);
	sidePanel.show('files');

	const screen = render(FilesList, { home });

	home.setChat(chat);
	if (sidePanel.folder === null) home.browser.restore(null); // the chat's own folder, as before C-497 (the list of folders has its own tests: files-home.svelte.test.ts)

	return { home, screen };
}

const rowNames = (container: Element) => [...container.querySelectorAll('[data-testid=side-dir], [data-testid=side-file]')].map((r) => r.querySelector('span span')?.textContent?.trim());

describe('the Folders view', () => {
	it('lists folders first, then files, with no path under the names, and a file opens as the tab @chat/<chat>/<path>', async () => {
		tree['c1:work'] = { names: ['charts/', 'data/', 'report.md'] };

		const { screen } = show('c1');

		await expect.poll(() => rowNames(screen.container)).toEqual(['charts', 'data', 'report.md']);
		expect(screen.container.querySelectorAll('[data-testid=side-dir]')).toHaveLength(2);
		expect(screen.container.textContent).not.toContain('work/report.md');
		await page.getByTestId('side-file').click();
		expect(sidePanel.items.some((i) => i.kind === 'file' && i.path === '@chat/c1/work/report.md')).toBe(true);
	});

	it('goes into a folder (never expanding in place), shows the path, and the path bar and Up go back', async () => {
		await page.viewport(1280, 800);
		tree['c1:work'] = { names: ['charts/', 'report.md'] };
		tree['c1:work/charts'] = { names: ['2026/', 'a.png'] };
		tree['c1:work/charts/2026'] = { names: ['q1.csv'] };

		const { screen } = show('c1');

		await expect.poll(() => rowNames(screen.container)).toEqual(['charts', 'report.md']);
		await page.getByTestId('side-dir').click();
		await expect.poll(() => rowNames(screen.container)).toEqual(['2026', 'a.png']);
		expect([...screen.container.querySelectorAll('[data-testid=files-crumbs] li')].map((li) => li.textContent?.trim())).toEqual(['This chat', 'charts']);
		expect(sidePanel.folder).toBe('work/charts');
		await page.getByTestId('side-dir').click();
		await expect.poll(() => screen.container.querySelector('[data-testid=files-crumb-current]')?.textContent).toBe('2026');
		await page.getByTestId('files-crumb').filter({ hasText: 'charts' }).click();
		await expect.poll(() => rowNames(screen.container)).toEqual(['2026', 'a.png']);
		await page.getByTestId('files-crumb').filter({ hasText: 'This chat' }).click();
		await expect.poll(() => rowNames(screen.container)).toEqual(['charts', 'report.md']);
		expect(sidePanel.folder).toBeNull(); // the top is kept as nothing
	});

	it('below 1024 px the path bar is an Up button and the folder name, 44 px tall', async () => {
		await page.viewport(600, 800);
		tree['c1:work'] = { names: ['charts/'] };
		tree['c1:work/charts'] = { names: ['a.png'] };

		const { screen } = show('c1');

		await expect.poll(() => rowNames(screen.container)).toEqual(['charts']);
		expect(screen.container.querySelector('[data-testid=files-up]')).toBeNull(); // the top has nowhere above it
		expect(screen.container.querySelector('[data-testid=files-folder-name]')?.textContent).toBe('This chat');
		await page.getByTestId('side-dir').click();
		await expect.poll(() => screen.container.querySelector('[data-testid=files-folder-name]')?.textContent).toBe('charts');

		const up = screen.container.querySelector('[data-testid=files-up]');

		expect(up?.getBoundingClientRect().height).toBeGreaterThanOrEqual(43.5);
		expect(up?.getBoundingClientRect().width).toBeGreaterThanOrEqual(43.5);
		await page.getByTestId('files-up').click();
		await expect.poll(() => rowNames(screen.container)).toEqual(['charts']);
	});

	it('moves with the arrow keys, Home and End, opens with Enter, and Backspace or Cmd+Up goes to the folder above and refocuses the folder just left', async () => {
		await page.viewport(1280, 800);
		tree['c1:work'] = { names: ['charts/', 'data/', 'report.md'] };
		tree['c1:work/charts'] = { names: ['a.png', 'b.png'] };

		const { screen } = show('c1');
		const focused = () => document.activeElement?.getAttribute('data-rel');
		const tabStops = () => [...screen.container.querySelectorAll('[data-testid=side-dir], [data-testid=side-file]')].filter((r) => r.getAttribute('tabindex') === '0').length;

		await expect.poll(() => rowNames(screen.container)).toEqual(['charts', 'data', 'report.md']);
		expect(tabStops()).toBe(1); // one tab stop, the arrows move inside
		const first = screen.container.querySelector('[data-testid=side-dir]');

		if (first instanceof HTMLElement) first.focus();

		await userEvent.keyboard('{ArrowDown}');
		expect(focused()).toBe('work/data');
		await userEvent.keyboard('{End}');
		expect(focused()).toBe('work/report.md');
		await userEvent.keyboard('{ArrowDown}');
		expect(focused()).toBe('work/report.md'); // the end stays the end
		await userEvent.keyboard('{Home}');
		expect(focused()).toBe('work/charts');
		await userEvent.keyboard('{Enter}');
		await expect.poll(() => rowNames(screen.container)).toEqual(['a.png', 'b.png']);
		await expect.poll(() => focused()).toBe('work/charts/a.png'); // the first row has the focus in the new folder
		await userEvent.keyboard('{Backspace}');
		await expect.poll(() => rowNames(screen.container)).toEqual(['charts', 'data', 'report.md']);
		await expect.poll(() => focused()).toBe('work/charts'); // the folder just left
		await userEvent.keyboard('{Enter}');
		await expect.poll(() => rowNames(screen.container)).toEqual(['a.png', 'b.png']);
		await userEvent.keyboard('{Meta>}{ArrowUp}{/Meta}');
		await expect.poll(() => rowNames(screen.container)).toEqual(['charts', 'data', 'report.md']);
	});

	it('is a list of items, not a tree', async () => {
		tree['c1:work'] = { names: ['charts/', 'a.md'] };

		const { screen } = show('c1');

		await expect.poll(() => rowNames(screen.container)).toEqual(['charts', 'a.md']);
		expect(screen.container.querySelector('[role=list]')).not.toBeNull();
		expect(screen.container.querySelectorAll('[role=listitem]')).toHaveLength(2);
		expect(screen.container.querySelector('[role=tree], [role=treeitem], [aria-expanded]')).toBeNull();
	});

	it('says what an empty folder is: nothing made yet at the top, empty below, and only hidden when noise is all that is there', async () => {
		tree['c1:work'] = { names: [] };
		tree['c1:work/empty'] = { names: [] };
		tree['c1:work/noisy'] = { hidden: 3, names: [] };

		const { home, screen } = show('c1');

		await expect.element(page.getByTestId('side-files-empty')).toHaveTextContent('Nothing in this chat yet.');
		home.browser.go('work/empty');
		await expect.element(page.getByTestId('side-files-empty')).toHaveTextContent('This folder is empty.');
		home.browser.go('work/noisy');
		await expect.element(page.getByTestId('side-files-empty')).toHaveTextContent('Only hidden files here. Show hidden to see them.');
		expect(screen.container.querySelectorAll('[data-testid=side-file]')).toHaveLength(0);
	});

	it('shows a skeleton while the first answer is out, never "empty" before it came', async () => {
		let release: (r: Response) => void = () => undefined;

		vi.stubGlobal('fetch', vi.fn((input: string) => (new URL(input).pathname === '/api/artifacts/dir' ? new Promise<Response>((resolve) => (release = resolve)) : Promise.resolve(new Response('{}', { status: 404 })))));

		const { screen } = show('c1');

		await expect.poll(() => screen.container.querySelector('[data-testid=side-files-loading]')).not.toBeNull();
		expect(screen.container.querySelector('[data-testid=side-files-empty]')).toBeNull();
		release(body('c1', 'work', { names: ['a.md'] }, false));
		await expect.poll(() => rowNames(screen.container)).toEqual(['a.md']);
	});

	it('says so with Retry when the store does not answer, and Retry reads again', async () => {
		down = true;
		tree['c1:work'] = { names: ['a.md'] };

		const { screen } = show('c1');

		await expect.poll(() => screen.container.querySelector('[data-testid=side-files-error]'), { timeout: 5000 }).not.toBeNull();
		down = false;
		await page.getByTestId('side-files-retry').click();
		await expect.poll(() => rowNames(screen.container)).toEqual(['a.md']);
	});

	it('Show hidden reads the folder with hidden=1, adds the noise, keeps its (N), and turns off for the next chat', async () => {
		tree['c1:work'] = { hidden: 2, names: ['a.md'] };
		tree['c2:work'] = { names: ['b.md'] };

		const { home, screen } = show('c1');
		const label = () => screen.container.querySelector('[data-testid=files-hidden-switch]')?.textContent?.replace(/\s+/g, ' ').trim();

		await expect.poll(label).toBe('Show hidden (2)');
		await expect.element(page.getByTestId('files-hidden-switch')).toHaveAttribute('aria-checked', 'false');
		tree['c1:work'] = { hidden: 2, names: ['pylibs/', 'a.md'] };
		await page.getByTestId('files-hidden-switch').click();
		await expect.poll(() => rowNames(screen.container)).toEqual(['pylibs', 'a.md']);
		expect(asked.at(-1)).toBe('c1|work|1');
		await expect.element(page.getByTestId('files-hidden-switch')).toHaveAttribute('aria-checked', 'true');
		expect(label()).toBe('Show hidden (2)');
		sidePanel.showingChat('c2');
		home.setChat('c2');
		await expect.poll(() => rowNames(screen.container)).toEqual(['b.md']);
		expect(screen.container.querySelector('[data-testid=files-hidden-switch]')).toBeNull(); // nothing hidden here, and the switch is off again
		expect(home.browser.hidden).toBe(false);
	});

	it('says the folder is gone and shows the one above it, when the quiet read finds it deleted', async () => {
		tree['c1:work'] = { names: ['charts/'] };
		tree['c1:work/charts'] = { names: ['a.png'] };

		const { home, screen } = show('c1');

		await expect.poll(() => rowNames(screen.container)).toEqual(['charts']);
		await page.getByTestId('side-dir').click();
		await expect.poll(() => rowNames(screen.container)).toEqual(['a.png']);
		delete tree['c1:work/charts'];
		tree['c1:work'] = { names: ['report.md'] };
		await home.browser.load(true); // the 15 s read
		await expect.poll(() => rowNames(screen.container)).toEqual(['report.md']);
		await expect.element(page.getByTestId('files-gone')).toHaveTextContent('That folder is gone, so this is the one above it.');
		expect(sidePanel.folder).toBeNull(); // the remembered folder is the one that exists
	});

	it('shows the "Earlier files" folder at the top when an older chat kept files there, and goes into it', async () => {
		tree['c1:work'] = { names: ['a.md'], over: { older: true } };
		tree['c1:'] = { names: ['old.md'] };

		const { screen } = show('c1');

		await expect.poll(() => rowNames(screen.container)).toEqual(['a.md', 'Earlier files']);
		await page.getByTestId('side-dir').click();
		await expect.poll(() => rowNames(screen.container)).toEqual(['old.md']);
		expect(asked.at(-1)).toBe('c1||0');
	});

	it('says how many more there are when the folder is longer than the rows it sends, and points at Recent for the project', async () => {
		tree['c1:work'] = { names: ['a.md'], over: { more: 120 } };

		const { home, screen } = show('c1');

		await expect.poll(() => rowNames(screen.container)).toEqual(['a.md']);
		expect(screen.container.querySelector('[data-testid=files-more]')?.textContent).toBe('And 120 more are not shown.');
		expect(screen.container.querySelector('[data-testid=files-project-line]')).toBeNull();
		home.mine = { chat: 'c1', files: [], project: { files: [], id: 'p', name: 'School' } };
		await expect.poll(() => screen.container.querySelector('[data-testid=files-project-line]')?.textContent).toBe("Files from School's other chats are under Recent.");
	});

	it('shows the other chat\'s folder when the chat changes, never the last chat\'s, even when the last chat answers late', async () => {
		const held: Record<string, (r: Response) => void> = {};

		vi.stubGlobal(
			'fetch',
			vi.fn((input: string) => {
				const url = new URL(input);

				if (url.pathname !== '/api/artifacts/dir') return Promise.resolve(new Response(JSON.stringify({ files: [], project: null })));

				const chat = url.searchParams.get('chat') ?? '';

				return new Promise<Response>((resolve) => (held[chat] = resolve));
			})
		);

		const { home, screen } = show('slow');

		await expect.poll(() => Object.keys(held)).toEqual(['slow']);
		sidePanel.showingChat('quick');
		home.setChat('quick');
		await expect.poll(() => Object.keys(held).sort()).toEqual(['quick', 'slow']);
		held.quick(body('quick', 'work', { names: ['quick.md'] }, false));
		await expect.poll(() => rowNames(screen.container)).toEqual(['quick.md']);
		held.slow(body('slow', 'work', { names: ['stale.md'] }, false));
		await new Promise((r) => setTimeout(r, 60));
		expect(rowNames(screen.container)).toEqual(['quick.md']);
	});

	it('switches to Recent and back, and keeps the choice for the next time', async () => {
		tree['c1:work'] = { names: ['charts/'] };

		const { screen } = show('c1');

		await expect.element(page.getByTestId('files-view-folders')).toHaveAttribute('aria-pressed', 'true');
		await page.getByTestId('files-view-recent').click();
		await expect.element(page.getByTestId('files-view-recent')).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(() => screen.container.querySelector('[data-testid=side-files-heading]')?.textContent).toBe('Made in this chat');
		expect(screen.container.querySelector('[data-testid=files-browser]')).toBeNull();
		await page.getByTestId('files-view-folders').click();
		await expect.poll(() => rowNames(screen.container)).toEqual(['charts']);
	});

	it('All files replaces both views, and has no switch between them', async () => {
		tree['c1:work'] = { names: ['charts/'] };

		const { home, screen } = show('c1');

		await expect.poll(() => rowNames(screen.container)).toEqual(['charts']);
		await page.getByTestId('files-all-toggle').click();
		expect(home.showAll).toBe(true);
		expect(screen.container.querySelector('[data-testid=files-views]')).toBeNull();
		expect(screen.container.querySelector('[data-testid=files-browser]')).toBeNull();
	});

	it('on the new-chat page (no chat yet) says there are no files, with no blank view under the path bar', async () => {
		const home = new PanelHome();

		home.browser.view = 'folders';
		home.setChat(null);

		const screen = render(FilesList, { home });

		await expect.element(page.getByTestId('side-files-empty')).toHaveTextContent('Nothing in this chat yet.');
		expect(screen.container.querySelectorAll('[data-testid=side-file], [data-testid=side-dir]')).toHaveLength(0);
		expect(asked).toEqual([]); // nothing was asked of the store
	});

	it('does not take the focus from the message box when a quiet read finds the folder gone', async () => {
		tree['c1:work'] = { names: ['charts/'] };
		tree['c1:work/charts'] = { names: ['a.png'] };

		const box = document.createElement('textarea');

		document.body.append(box);

		const { home, screen } = show('c1');

		await expect.poll(() => rowNames(screen.container)).toEqual(['charts']);
		await page.getByTestId('side-dir').click();
		await expect.poll(() => rowNames(screen.container)).toEqual(['a.png']);
		box.focus();
		delete tree['c1:work/charts'];
		tree['c1:work'] = { names: ['report.md'] };
		await home.browser.load(true); // the 15 s read finds the folder deleted while the person types
		await expect.poll(() => rowNames(screen.container)).toEqual(['report.md']);
		await new Promise((r) => setTimeout(r, 80));
		expect(document.activeElement).toBe(box);
		box.remove();
	});

	it('shows the top with the gone line for a hostile remembered folder, and never asks the store for it', async () => {
		tree['c1:work'] = { names: ['a.md'] };
		sidePanel.showingChat('c1');
		sidePanel.show('files');
		sidePanel.setFolder('work/.ssh/keys');

		const { screen } = show('c1');

		await expect.poll(() => rowNames(screen.container)).toEqual(['a.md']);
		await expect.element(page.getByTestId('files-gone')).toBeVisible();
		expect(asked).toEqual(['c1|work|0']);
		expect(sidePanel.folder).toBeNull(); // forgotten
	});

	it('shows the top with the gone line when the store answers 400 for the remembered folder, not an error', async () => {
		tree['c1:work'] = { names: ['a.md'] };
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: string) => {
				const url = new URL(input);

				if (url.pathname !== '/api/artifacts/dir') return new Response(JSON.stringify({ files: [], project: null }));

				const path = url.searchParams.get('path') ?? '';

				asked.push(path);

				return path === 'work' ? body('c1', 'work', tree['c1:work'], false) : new Response('{"error":"no"}', { status: 400 });
			})
		);
		sidePanel.showingChat('c1');
		sidePanel.show('files');
		sidePanel.setFolder('work/ok/deeper');

		const { screen } = show('c1');

		await expect.poll(() => rowNames(screen.container)).toEqual(['a.md']);
		await expect.element(page.getByTestId('files-gone')).toBeVisible();
		expect(screen.container.querySelector('[data-testid=side-files-error]')).toBeNull();
		expect(asked).toEqual(['work/ok/deeper', 'work']);
	});

	it('reads the open folder every 15 seconds only while the Folders view is on screen', async () => {
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
		tree['c1:work'] = { names: ['a.md'] };

		try {
			const { home, screen } = show('c1');

			await expect.poll(() => rowNames(screen.container)).toEqual(['a.md']);

			const before = asked.length;

			await vi.advanceTimersByTimeAsync(15_100);
			expect(asked.length).toBe(before + 1); // positive control: the poll reads the folder while it is shown
			home.browser.setView('recent'); // the Folders view goes away
			await expect.poll(() => screen.container.querySelector('[data-testid=files-browser]')).toBeNull();

			const after = asked.length;

			await vi.advanceTimersByTimeAsync(31_000);
			expect(asked.length).toBe(after);
		} finally {
			vi.useRealTimers();
		}
	});

	it('Show hidden that cannot be read puts the switch back and says so', async () => {
		tree['c1:work'] = { hidden: 2, names: ['a.md'] };

		const { screen } = show('c1');

		await expect.poll(() => screen.container.querySelector('[data-testid=files-hidden-switch]')).not.toBeNull();
		await expect.element(page.getByTestId('files-hidden-switch')).toHaveAttribute('aria-checked', 'false');
		down = true;
		await page.getByTestId('files-hidden-switch').click();
		await expect.element(page.getByTestId('files-switch-failed')).toBeVisible();
		await expect.element(page.getByTestId('files-hidden-switch')).toHaveAttribute('aria-checked', 'false');
		await expect.poll(() => rowNames(screen.container)).toEqual(['a.md']);
	});

	it('writes out invisible characters in a name, shows the whole name in a tooltip, and isolates its direction', async () => {
		tree['c1:work'] = { names: ['a\u200bb/', 'x\u202Egpj.exe'] };

		const { screen } = show('c1');

		await expect.poll(() => rowNames(screen.container)).toEqual(['a<U+200B>b', 'x<U+202E>gpj.exe']);

		const name = screen.container.querySelector('[data-testid=side-dir] span span');

		expect(name?.getAttribute('title')).toBe('a\u200bb');
		expect(name?.getAttribute('dir')).toBe('auto');
	});
});

describe('a file tab the Recent list does not hold', () => {
	function tab(path: string): { home: PanelHome; screen: ReturnType<typeof render> } {
		const home = new PanelHome();

		sidePanel.showingChat('c1');
		sidePanel.show('files', path);
		home.mine = { chat: 'c1', files: [], project: null };

		const screen = render(PanelContent, { home });

		return { home, screen };
	}

	afterEach(() => {
		cleanup(); // the view goes first, so it never draws a tab that was just closed
		sidePanel.closeTab('file:@chat/c1/work/deep/old.md');
	});

	it('is found in its own folder, and the viewer opens', async () => {
		tree['c1:work/deep'] = { names: ['old.md'] };
		vi.stubGlobal('fetch', vi.fn(async (input: string) => (new URL(input).pathname === '/api/artifacts/dir' ? body('c1', 'work/deep', tree['c1:work/deep'], true) : new Response('# old', { status: 200 }))));

		const { screen } = tab('@chat/c1/work/deep/old.md');

		await expect.poll(() => screen.container.querySelector('[data-testid=artifact-viewer]')).not.toBeNull();
		expect(screen.container.querySelector('[data-testid=side-file-missing]')).toBeNull();
	});

	it('says the file is gone when its folder says so', async () => {
		tree['c1:work/deep'] = { names: [] };
		vi.stubGlobal('fetch', vi.fn(async (input: string) => (new URL(input).pathname === '/api/artifacts/dir' ? body('c1', 'work/deep', tree['c1:work/deep'], true) : new Response('', { status: 404 }))));

		const { screen } = tab('@chat/c1/work/deep/old.md');

		await expect.poll(() => screen.container.querySelector('[data-testid=side-file-missing]')).not.toBeNull();
	});

	it('offers Retry (never a skeleton for ever) when the lookup gets no answer, and Retry finds it', async () => {
		let up = false;

		tree['c1:work/deep'] = { names: ['old.md'] };
		vi.stubGlobal('fetch', vi.fn(async (input: string) => (new URL(input).pathname !== '/api/artifacts/dir' ? new Response('# old') : up ? body('c1', 'work/deep', tree['c1:work/deep'], true) : new Response('{}', { status: 500 }))));

		const { screen } = tab('@chat/c1/work/deep/old.md');

		await expect.poll(() => screen.container.querySelector('[data-testid=side-file-error]')).not.toBeNull();
		expect(screen.container.querySelector('[data-testid=side-file-missing]')).toBeNull();
		up = true;
		await page.getByTestId('side-file-retry').click();
		await expect.poll(() => screen.container.querySelector('[data-testid=artifact-viewer]')).not.toBeNull();
	});
});
