// "This chat" in the Files tab (C-497 S3): a chat with folders attached opens on the list of them, in sections, with no machine path for its own work folder; each row is entered one level at a
// time and its files open as @root tabs (every kind of file: markdown, PNG, PDF, code, an unknown binary); dotfiles are plain rows (no Show hidden); a folder that is gone has no way in; the row menu
// makes a folder the working folder or takes it off the project through ONE confirm that names how many chats it touches; the empty words are never false.
import '../../src/app.css';
import FilesList from '#lib/components/app/side-panel/FilesList.svelte';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import { PanelHome } from '#lib/utils/panel-home.svelte.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';

const KEY = 'a1b2c3d4e5f60718';
const GONE_ROW = {
	access: 'ask',
	attached: true,
	isCwd: false,
	key: '',
	label: 'Old',
	own: false,
	path: '~/Old',
	status: 'missing'
};
const ROOTS = [
	{
		access: 'always',
		attached: false,
		isCwd: true,
		key: 'chat',
		label: 'Made in this chat',
		own: true,
		path: '',
		status: 'ok'
	},
	{
		access: 'ask',
		attached: true,
		isCwd: false,
		key: KEY,
		label: 'Papers',
		own: false,
		path: '~/Papers',
		status: 'ok'
	}
];
const NAMES = ['.git/', 'docs/', 'notes.md', 'pic.png', 'paper.pdf', 'run.py', 'blob.bin', '.env'];

let roots: object[] = ROOTS;
let inProject = ['c1', 'c2', 'c3'];
let isProject = true;
let leftOut = { count: 0, reasons: [] as string[] };
let posts: string[] = [];
let asked: string[] = [];

const KINDS: Record<string, string> = {
	bin: 'other',
	env: 'other',
	md: 'document',
	pdf: 'document',
	png: 'image',
	py: 'code'
};

function entries(path: string) {
	return NAMES.map((n) => {
		const dir = n.endsWith('/');
		const name = dir ? n.slice(0, -1) : n;
		const rel = path === '' ? name : `${path}/${name}`;

		return {
			kind: dir ? 'dir' : 'file',
			modified: Date.now() / 1000 - 7200,
			name,
			open: `@root/c1/${KEY}/${rel}`,
			rel,
			size: 5,
			type: dir ? 'folder' : (KINDS[name.split('.').pop() ?? ''] ?? 'other')
		};
	});
}

beforeEach(() => {
	roots = ROOTS;
	inProject = ['c1', 'c2', 'c3'];
	isProject = true;
	leftOut = { count: 0, reasons: [] };
	posts = [];
	asked = [];
	vi.spyOn(toolsStore, 'resolveServerHome').mockResolvedValue('/Users/me');
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: string, init?: { method?: string; body?: string }) => {
			const url = new URL(input);

			if (url.pathname === '/api/ui-token') return new Response(JSON.stringify({ token: 't' }));

			if (url.pathname === '/api/artifacts/roots')
				return new Response(JSON.stringify({ chat: 'c1', leftOut, roots }));

			if (url.pathname === '/api/artifacts/rootdir') {
				asked.push(`${url.searchParams.get('root')}|${url.searchParams.get('path')}`);

				return new Response(
					JSON.stringify({
						chat: 'c1',
						entries: entries(url.searchParams.get('path') ?? ''),
						hiddenCount: 0,
						more: 0,
						moreAtLeast: false,
						path: url.searchParams.get('path')
					})
				);
			}

			if (url.pathname === '/api/workspaces/one')
				return new Response(
					JSON.stringify({
						chats: inProject.map((id) => ({ id, lastModified: 1, name: id })),
						created: 1,
						folders: [],
						id: 'w1',
						name: 'School',
						project: isProject,
						visible: true
					})
				);

			if (url.pathname.startsWith('/api/workspaces/') && init?.method === 'POST') {
				posts.push(`${url.pathname}|${init.body}`);

				return new Response(
					JSON.stringify({ label: 'Papers', path: '/Users/me/Papers', reset: [] })
				);
			}

			return new Response(JSON.stringify({ files: [], project: null }));
		})
	);
	conversationsStore.activeConversation = {
		currNode: null,
		id: 'c1',
		lastModified: 1,
		name: 'CS329Z',
		workspaceId: 'w1'
	};
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	conversationsStore.activeConversation = null;
	sidePanel.closeTab('view:files');
	sidePanel.setFolder(null);
	cleanup();
});

function show(): { home: PanelHome; screen: ReturnType<typeof render> } {
	const home = new PanelHome();

	home.browser.view = 'folders';
	sidePanel.showingChat('c1');
	sidePanel.show('files');

	const screen = render(FilesList, { home });

	home.setChat('c1');

	return { home, screen };
}

const rowNames = (container: Element) =>
	[...container.querySelectorAll('[data-testid=side-dir], [data-testid=side-file]')].map((r) =>
		r.querySelector('span span')?.textContent?.trim()
	);

describe('"This chat" with folders attached', () => {
	it('opens on the list: Made in this chat with no machine path, then the attached folder with its ~/ path and access note', async () => {
		const { screen } = show();

		await expect.element(page.getByTestId('files-home')).toBeVisible();
		expect(screen.container.querySelector('[data-testid=files-section-own]')?.textContent).toBe(
			'Made in this chat'
		);
		expect(
			screen.container.querySelector('[data-testid=files-section-attached]')?.textContent
		).toBe('Attached folders');

		const lines = [...screen.container.querySelectorAll('[data-testid=files-root-line]')].map(
			(l) => l.textContent
		);

		expect(lines[0]).not.toContain('/');
		expect(lines[1]).toBe('~/Papers · Asks each time');
		expect(screen.container.querySelector('[data-testid=files-root-working]')).not.toBeNull(); // the chat's own folder is the working folder
		expect(screen.container.querySelector('[data-testid=side-files-empty]')).toBeNull();
	});

	it('says a folder that is gone has no way in, and counts the folders that are not shown with the reason', async () => {
		roots = [...ROOTS, GONE_ROW];
		leftOut = { count: 2, reasons: ['the whole disk', 'your home folder'] };

		const { screen } = show();

		await expect.element(page.getByTestId('files-root-missing')).toBeVisible();
		expect(
			screen.container.querySelector('[data-testid=files-root-missing]')?.textContent
		).toContain('This folder is not there any more.');
		expect(screen.container.querySelectorAll('[data-testid=files-root]')).toHaveLength(2);
		expect(screen.container.querySelector('[data-testid=files-left-out]')?.textContent).toBe(
			'2 folders are not shown: the whole disk, your home folder.'
		);
	});

	it('goes into the folder one level at a time, lists dotfiles and .git like any row, has no Show hidden, and Up/This chat go back', async () => {
		await page.viewport(1280, 800);

		const { screen } = show();

		await expect.element(page.getByTestId('files-home')).toBeVisible();
		await page.getByTestId('files-root').filter({ hasText: 'Papers' }).click();
		await expect
			.poll(() => rowNames(screen.container))
			.toEqual(['.git', 'docs', 'notes.md', 'pic.png', 'paper.pdf', 'run.py', 'blob.bin', '.env']);
		expect(asked.at(-1)).toBe(`${KEY}|`);
		expect(screen.container.querySelector('[data-testid=files-hidden-switch]')).toBeNull();
		expect(
			[...screen.container.querySelectorAll('[data-testid=files-crumbs] li')].map((li) =>
				li.textContent?.trim()
			)
		).toEqual(['This chat', 'Papers']);
		await page.getByTestId('side-dir').filter({ hasText: 'docs' }).click();
		await expect.poll(() => asked.at(-1)).toBe(`${KEY}|docs`);
		await page.getByTestId('files-crumb').filter({ hasText: 'This chat' }).click();
		await expect.element(page.getByTestId('files-home')).toBeVisible();
	});

	it.each([
		['notes.md', 'notes.md'],
		['pic.png', 'pic.png'],
		['paper.pdf', 'paper.pdf'],
		['run.py', 'run.py'],
		['blob.bin', 'blob.bin'],
		['.env', '.env']
	])('opens %s as the tab @root/<chat>/<key>/<file>, the tab every viewer reads', async (name) => {
		const { screen } = show();

		await expect.element(page.getByTestId('files-home')).toBeVisible();
		await page.getByTestId('files-root').filter({ hasText: 'Papers' }).click();
		await expect.poll(() => rowNames(screen.container)).toContain(name);
		await page.getByTestId('side-file').filter({ hasText: name }).first().click();
		expect(
			sidePanel.items.some((i) => i.kind === 'file' && i.path === `@root/c1/${KEY}/${name}`)
		).toBe(true);
	});

	it('a folder taken off the project shows the one plain line and a way back, never an error', async () => {
		sidePanel.showingChat('c1');
		sidePanel.setFolder(`@root/${KEY}`);
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: string) =>
				new URL(input).pathname === '/api/artifacts/rootdir'
					? new Response('{}', { status: 404 })
					: new Response(JSON.stringify({ chat: 'c1', leftOut, roots }))
			)
		);

		const { home } = show();

		await expect.element(page.getByTestId('files-detached')).toBeVisible();
		await expect.element(page.getByText('This folder is not attached any more.')).toBeVisible();
		await page.getByTestId('files-detached-back').click();
		await expect.element(page.getByTestId('files-home')).toBeVisible();
		expect(home.browser.root).toBe('home');
	});
});

describe('what a row can do, in place', () => {
	it('"Make this the working folder" sets this chat\'s folder to the real path of the ~/ one, and says so', async () => {
		const set = vi.spyOn(conversationsStore.preferences, 'setCwd').mockResolvedValue(undefined);

		vi.spyOn(chatStore, 'recordCwdChange').mockResolvedValue(undefined);

		show();
		await expect.element(page.getByTestId('files-home')).toBeVisible();
		await page.getByRole('button', { name: 'Actions for Papers' }).click();
		await page.getByTestId('files-root-work').click();
		await expect.poll(() => set.mock.calls.at(-1)?.[0]).toBe('/Users/me/Papers');
		await expect
			.element(page.getByTestId('files-root-note'))
			.toHaveTextContent("Papers is now this chat's working folder.");
	});

	it('after "Make this the working folder" the row says it works without asking and carries the badge; the own folder going back restores the old text', async () => {
		vi.spyOn(conversationsStore.preferences, 'setCwd').mockResolvedValue(undefined);
		vi.spyOn(chatStore, 'recordCwdChange').mockResolvedValue(undefined);

		const { screen } = show();
		const lines = () => [...screen.container.querySelectorAll('[data-testid=files-root-line]')].map((l) => l.textContent);

		await expect.element(page.getByTestId('files-home')).toBeVisible();
		expect(lines()[1]).toBe('~/Papers · Asks each time');
		// what the store answers once the chat's folder is Papers
		roots = [
			{ ...ROOTS[0], isCwd: false },
			{ ...ROOTS[1], isCwd: true }
		];
		await page.getByRole('button', { name: 'Actions for Papers' }).click();
		await page.getByTestId('files-root-work').click();
		await expect.poll(() => lines()[1]).toBe('~/Papers · Works without asking in this chat');
		expect(screen.container.querySelectorAll('[data-testid=files-root-working]')).toHaveLength(1);
		expect(screen.container.querySelectorAll('[data-testid=files-root-item]')[0].querySelector('[data-testid=files-root-working]')).toBeNull();
		// the chat's own folder becomes the working one again
		roots = ROOTS;
		await page.getByRole('button', { name: 'Actions for Chat files' }).click();
		await page.getByTestId('files-root-work').click();
		await expect.poll(() => lines()[1]).toBe('~/Papers · Asks each time');
	});

	it('"Take off the project" asks ONE question naming how many chats it touches, then detaches the real path', async () => {
		show();
		await expect.element(page.getByTestId('files-home')).toBeVisible();
		await page.getByRole('button', { name: 'Actions for Papers' }).click();
		await page.getByTestId('files-root-remove').click();
		await expect
			.element(page.getByTestId('files-root-words'))
			.toHaveTextContent('for all 3 chats in it');
		expect(posts).toEqual([]);
		await page.getByTestId('files-root-confirm').click();
		await expect
			.poll(() => posts)
			.toEqual(['/api/workspaces/detach|{"id":"w1","path":"/Users/me/Papers"}']);
	});

	it('Take off names only the truth: one chat in the project says so, not "all 1 chat"', async () => {
		inProject = ['c1'];
		show();
		await expect.element(page.getByTestId('files-home')).toBeVisible();
		await page.getByRole('button', { name: 'Actions for Papers' }).click();
		await page.getByTestId('files-root-remove').click();

		const words = page.getByTestId('files-root-words');

		await expect.element(words).toHaveTextContent('This chat is the only one in it.');
		expect(document.body.textContent).not.toContain('all 1 chat');
	});

	it('a chat with no project says "this chat" everywhere, never "project"', async () => {
		isProject = false;
		inProject = ['c1'];
		show();
		await expect.element(page.getByTestId('files-home')).toBeVisible();
		await page.getByRole('button', { name: 'Actions for Papers' }).click();
		await expect.element(page.getByTestId('files-root-remove')).toHaveTextContent('Take off this chat');
		await page.getByTestId('files-root-remove').click();
		await expect.element(page.getByTestId('files-root-words')).toHaveTextContent('It comes off this chat.');
		expect(document.body.textContent).not.toContain('this project');
	});

	it('a folder that is gone still has its row menu in the tab order', async () => {
		roots = [...ROOTS, GONE_ROW];
		show();
		await expect.element(page.getByTestId('files-root-missing')).toBeVisible();
		await page.getByRole('button', { name: 'Actions for Old' }).click();
		expect(document.querySelector('[data-testid=files-root-remove]')).not.toBeNull();
		expect(document.querySelector('[aria-label="Actions for Old"]')?.getAttribute('tabindex')).toBe('0');
	});

	it('the own folder has no Take off, and a folder that is already the working folder has no Make', async () => {
		show();
		await expect.element(page.getByTestId('files-home')).toBeVisible();
		await page.getByRole('button', { name: 'Actions for Papers' }).click();
		await expect.element(page.getByTestId('files-root-work')).toBeVisible();
		expect(document.querySelectorAll('[data-testid=files-root-menu]')).toHaveLength(1); // the own row is the working folder and not attached: nothing to do there
	});
});

describe('a chat with no folder besides its own', () => {
	it('opens on its own folder, as before, and its empty words say only what is true', async () => {
		roots = [ROOTS[0]];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: string) =>
				new URL(input).pathname === '/api/artifacts/roots'
					? new Response(JSON.stringify({ chat: 'c1', leftOut, roots }))
					: new Response(
							JSON.stringify({ chat: 'c1', entries: [], hiddenCount: 0, more: 0, path: 'work' })
						)
			)
		);

		show();
		await expect
			.element(page.getByTestId('side-files-empty'))
			.toHaveTextContent('Nothing in this chat yet. What I make or download here shows up here.');
		expect(document.querySelector('[data-testid=files-home]')).toBeNull();
	});

	it('with attached folders, the own folder being empty says only that nothing was MADE', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: string) =>
				new URL(input).pathname === '/api/artifacts/roots'
					? new Response(JSON.stringify({ chat: 'c1', leftOut, roots }))
					: new Response(
							JSON.stringify({ chat: 'c1', entries: [], hiddenCount: 0, more: 0, path: 'work' })
						)
			)
		);

		show();
		await expect.element(page.getByTestId('files-home')).toBeVisible();
		await page.getByTestId('files-root').filter({ hasText: 'Chat files' }).click();
		await expect
			.element(page.getByTestId('side-files-empty'))
			.toHaveTextContent('Nothing made in this chat yet.');
	});
});
