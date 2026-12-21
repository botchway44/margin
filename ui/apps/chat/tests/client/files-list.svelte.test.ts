// The Files view's Recent list of the chat on screen (docs/plans/panel-tabs.md, FilesList.svelte): "This chat" and, in a project, "Project"; the empty states; the
// "All files" switch (the whole sandbox, off by default); and another chat coming on screen shows ITS files, never the last chat's.
import '../../src/app.css';
import FilesList from '#lib/components/app/side-panel/FilesList.svelte';
import type { ChatFile } from '#lib/services/chat-files.service.ts';
import type { HomeSnapshot } from '#lib/services/home.service.ts';
import { PanelHome } from '#lib/utils/panel-home.svelte.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const NOW = Date.now() / 1000;

function file(name: string, over: Partial<ChatFile> = {}): ChatFile {
	return { kind: 'document', modified: NOW - 7200, name, path: `@chat/c1/work/${name}`, preview: '', rel: `work/${name}`, size: 3, ...over };
}

function snap(artifacts: ChatFile[]): HomeSnapshot {
	return { approvals: 'unknown', artifacts, catchup: null, chatTimes: [], chats: [], jobs: [], model: null, needs: null, pinned: [], sandbox: null, store: true, tasks: [], updates: null };
}

function homeWith(mine: { files: ChatFile[]; project?: { files: ChatFile[]; id: string; name: string } }, sandbox: ChatFile[] = []): PanelHome {
	const home = new PanelHome();

	home.snap = snap(sandbox);
	home.mine = { chat: 'c1', files: mine.files, project: mine.project ?? null };
	home.browser.view = 'recent'; // these are the Recent view's tests (the Folders view has its own: files-browser.svelte.test.ts)

	return home;
}

afterEach(() => vi.unstubAllGlobals());

describe('the Files view', () => {
	it("lists this chat's files with a path inside the chat folder and no machine path", async () => {
		const screen = render(FilesList, { home: homeWith({ files: [file('report.md'), file('sales.csv')] }) });

		await expect.element(page.getByText('Made in this chat', { exact: true })).toBeVisible();

		const rows = screen.container.querySelectorAll('[data-testid="side-file"]');

		expect(rows).toHaveLength(2);
		expect(rows[0].textContent).toContain('work/report.md');
		expect(rows[0].textContent).not.toContain('@chat');
		expect(screen.container.querySelector('[data-testid="side-files-project-heading"]')).toBeNull();
	});

	it('says plainly when this chat has no files yet', async () => {
		render(FilesList, { home: homeWith({ files: [] }) });

		await expect.element(page.getByText('Nothing in this chat yet. What I make or download here shows up here.')).toBeVisible();
	});

	it("adds the project's files as a second group, each naming its chat", async () => {
		const other = file('paper.pdf', { chatId: 'c2', chatName: 'Notes', path: '@chat/c2/work/paper.pdf' });
		const screen = render(FilesList, { home: homeWith({ files: [file('a.txt')], project: { files: [other], id: 'p', name: 'School' } }) });

		await expect.element(page.getByTestId('side-files-project-heading')).toHaveTextContent('Project');
		await expect.element(page.getByTestId('side-files-project-heading')).toHaveTextContent('School');
		expect(screen.container.querySelectorAll('[data-testid="side-file"]')).toHaveLength(2);
		expect(screen.container.textContent).toContain('Notes');
	});

	it("says so when the project's other chats have no files", async () => {
		render(FilesList, { home: homeWith({ files: [file('a.txt')], project: { files: [], id: 'p', name: 'School' } }) });

		await expect.element(page.getByTestId('side-files-project-empty')).toBeVisible();
	});

	it('shows the whole sandbox only after the All files switch, and back again', async () => {
		const screen = render(FilesList, { home: homeWith({ files: [file('mine.txt')] }, [file('old1.md', { path: 'old1.md', rel: 'old1.md' }), file('old2.md', { path: 'old2.md', rel: 'old2.md' })]) });
		const toggle = page.getByTestId('files-all-toggle');

		await expect.element(toggle).toHaveAttribute('aria-pressed', 'false');
		expect(screen.container.textContent).not.toContain('old1.md');
		await toggle.click();
		await expect.element(toggle).toHaveAttribute('aria-pressed', 'true');
		expect(screen.container.querySelectorAll('[data-testid="side-file"]')).toHaveLength(2);
		expect(screen.container.textContent).not.toContain('mine.txt');
		await toggle.click();
		expect(screen.container.textContent).toContain('mine.txt');
	});

	it("shows the other chat's files when the chat changes, never the last chat's, and a new chat shows none", async () => {
		const answers: Record<string, ChatFile[]> = { a: [file('from-a.txt')], b: [file('from-b.txt')], fresh: [] };

		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) => {
				const chat = new URL(url).searchParams.get('chat') ?? '';

				return new Response(JSON.stringify({ files: answers[chat] ?? [], project: null }));
			})
		);

		const home = new PanelHome();

		home.browser.view = 'recent';

		const screen = render(FilesList, { home });

		home.setChat('a');
		await expect.poll(() => screen.container.textContent).toContain('from-a.txt');
		home.showAll = true;
		home.setChat('b');
		expect(home.showAll).toBe(false); // the switch is off again for the chat that comes on screen
		expect(home.mine).toBeNull(); // nothing of chat a is left to show
		await expect.poll(() => screen.container.textContent).toContain('from-b.txt');
		expect(screen.container.textContent).not.toContain('from-a.txt');
		home.setChat('fresh');
		await expect.poll(() => screen.container.querySelector('[data-testid="side-files-empty"]')).not.toBeNull();
		expect(screen.container.querySelectorAll('[data-testid="side-file"]')).toHaveLength(0);
	});

	it('ignores a slow answer for a chat that is no longer on screen', async () => {
		let release: (value: Response) => void = () => undefined;

		vi.stubGlobal(
			'fetch',
			vi.fn((url: string) => {
				const chat = new URL(url).searchParams.get('chat');

				return chat === 'slow' ? new Promise<Response>((resolve) => (release = resolve)) : Promise.resolve(new Response(JSON.stringify({ files: [file('fast.txt')], project: null })));
			})
		);

		const home = new PanelHome();

		home.setChat('slow');
		home.setChat('quick');
		await expect.poll(() => home.mine?.files.length).toBe(1);
		release(new Response(JSON.stringify({ files: [file('stale.txt'), file('stale2.txt')], project: null })));
		await new Promise((r) => setTimeout(r, 50));
		expect(home.mine?.files.map((f) => f.name)).toEqual(['fast.txt']);
	});

	it('shows the empty state at once on the new-chat page (no chat yet, nothing to wait for)', async () => {
		const home = new PanelHome();

		home.browser.view = 'recent';

		const screen = render(FilesList, { home });

		home.setChat('x');
		home.setChat(null);
		await expect.poll(() => screen.container.querySelector('[data-testid="side-files-empty"]')).not.toBeNull();
	});

	it('an older read of the same chat that answers last does not replace the newer answer', async () => {
		const releases: ((value: Response) => void)[] = [];

		vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => releases.push(resolve))));

		const home = new PanelHome();

		home.setChat('a');
		const second = home.loadMine(); // the poll, while the first read is still out

		releases[1](new Response(JSON.stringify({ files: [file('new.txt')], project: null })));
		await second;
		releases[0](new Response(JSON.stringify({ files: [file('old.txt')], project: null })));
		await new Promise((r) => setTimeout(r, 50));
		expect(home.mine?.files.map((f) => f.name)).toEqual(['new.txt']);
	});
});
