// "Dropped into this chat" (C-498): the home screen of "This chat" lists the files dropped into the chat with where each came from ("Path not recorded" when none was kept), a chat with none shows no
// section, a row opens the file as the tab @drop/<chat>/<messageId>/<index>, and every kind of file is drawn by the same viewers as any other file, read from its message (never from the shown path).
import '../../src/app.css';
import { blankPdf } from './components/pdf-blank.ts';
import FilesList from '#lib/components/app/side-panel/FilesList.svelte';
import PanelContent from '#lib/components/app/side-panel/PanelContent.svelte';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import { PanelHome } from '#lib/utils/panel-home.svelte.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';

// a 1x1 transparent PNG
const PNG = Uint8Array.from(
	atob(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
	),
	(c) => c.charCodeAt(0)
);
const OWN = {
	access: 'always',
	attached: false,
	isCwd: true,
	key: 'chat',
	label: 'Made in this chat',
	own: true,
	path: '',
	status: 'ok'
};

interface Dropped {
	name: string;
	type: string;
	size: number;
	origin: string | null;
	folder: string | null;
	body: BlobPart;
	mime: string;
}

let files: Dropped[] = [];
let asked: string[] = [];
let tokens: (string | null)[] = [];

beforeEach(() => {
	asked = [];
	tokens = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: string, init?: { headers?: Record<string, string> }) => {
			const url = new URL(input);

			if (url.pathname === '/api/ui-token') return new Response(JSON.stringify({ token: 't' }));

			if (url.pathname === '/api/artifacts/roots')
				return new Response(
					JSON.stringify({ chat: 'c1', leftOut: { count: 0, reasons: [] }, roots: [OWN] })
				);

			const one = /^\/api\/chats\/c1\/attachments\/([^/]+)\/(\d+)$/.exec(url.pathname);

			if (one) {
				asked.push(`${one[1]}/${one[2]}`);
				tokens.push(init?.headers?.['x-margin-ui'] ?? null);

				const file = files[Number(one[2])];

				return file === undefined || one[1] !== 'm1'
					? new Response('{}', { status: 404 })
					: new Response(file.body, { headers: { 'content-type': file.mime } });
			}

			if (url.pathname === '/api/chats/c1/attachments')
				return new Response(
					JSON.stringify({
						files: files.map((f, index) => ({
							folder: f.folder,
							index,
							messageId: 'm1',
							name: f.name,
							origin: f.origin,
							size: f.size,
							type: f.type,
							when: 1
						})),
						total: files.length
					})
				);

			return new Response(JSON.stringify({ files: [], project: null }));
		})
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
	sidePanel.closeTab('view:files');
	sidePanel.setFolder(null);
	cleanup();
});

const NOTE: Dropped = {
	body: '# Hello from the dropped note',
	folder: 'School',
	mime: 'text/plain',
	name: 'note.md',
	origin: '~/Documents/School/note.md',
	size: 29,
	type: 'TEXT'
};
const OLD: Dropped = {
	body: 'old words',
	folder: null,
	mime: 'text/plain',
	name: 'old.txt',
	origin: null,
	size: 9,
	type: 'TEXT'
};

function show(): { home: PanelHome; screen: ReturnType<typeof render> } {
	const home = new PanelHome();

	home.browser.view = 'folders';
	sidePanel.showingChat('c1');
	sidePanel.show('files');

	const screen = render(FilesList, { home });

	home.setChat('c1');

	return { home, screen };
}

describe('the section on the home screen', () => {
	it('lists each file with its folder and ~/ path, or "Path not recorded", and shows the section title', async () => {
		files = [NOTE, OLD];

		const { screen } = show();

		await expect
			.element(page.getByTestId('files-section-drops'))
			.toHaveTextContent('Dropped into this chat');
		expect(
			[...screen.container.querySelectorAll('[data-testid=files-drop-where]')].map(
				(e) => e.textContent
			)
		).toEqual(['School · ~/Documents/School/note.md', 'Path not recorded']);
		expect(screen.container.querySelectorAll('[data-testid=files-drop]')).toHaveLength(2);
		expect(screen.container.querySelector('[data-testid=files-drop] [aria-expanded]')).toBeNull(); // a list of rows, nothing expands
	});

	it('a chat with no dropped file has no section and no empty stub', async () => {
		files = [];

		const { screen } = show();

		await expect
			.poll(() =>
				screen.container.querySelector(
					'[data-testid=side-files-empty], [data-testid=files-browser]'
				)
			)
			.not.toBeNull();
		await new Promise((r) => setTimeout(r, 200));
		expect(screen.container.querySelector('[data-testid=files-section-drops]')).toBeNull();
		expect(screen.container.querySelector('[data-testid=files-drop]')).toBeNull();
	});

	it('a row opens the file as the tab @drop/<chat>/<messageId>/<index>', async () => {
		files = [NOTE, OLD];
		show();
		await page.getByTestId('files-drop').filter({ hasText: 'old.txt' }).click();
		expect(sidePanel.items.some((i) => i.kind === 'file' && i.path === '@drop/c1/m1/1')).toBe(true);
		sidePanel.closeTab('file:@drop/c1/m1/1');
	});
});

describe('every kind of dropped file is drawn by the viewer, read from its message with the page token', () => {
	function open(id: string): ReturnType<typeof render> {
		const home = new PanelHome();

		sidePanel.showingChat('c1');
		sidePanel.show('files', id);
		home.mine = { chat: 'c1', files: [], project: null };

		return render(PanelContent, { home });
	}

	afterEach(() => {
		cleanup();
		for (const n of [0, 1, 2, 3, 4, 5, 9]) sidePanel.closeTab(`file:@drop/c1/m1/${n}`);
	});

	const textOf = (screen: ReturnType<typeof render>) =>
		screen.container.querySelector('[data-testid=asktext-view]')?.textContent ?? '';

	it.each([
		[0, 'a markdown note', { ...NOTE }, '# Hello from the dropped note'],
		[1, 'Python code', { ...OLD, body: 'print("hi")\n', name: 'run.py' }, 'print("hi")'],
		[2, 'a csv table', { ...OLD, body: 'a,b\n1,2\n', name: 'table.csv' }, 'a,b']
	])('%i: %s opens in the text viewer', async (n, _kind, file, words) => {
		files = [];
		files[n] = file;
		files = Array.from({ length: n + 1 }, (_, i) => files[i] ?? OLD);

		const screen = open(`@drop/c1/m1/${n}`);

		await expect.poll(() => textOf(screen)).toContain(words);
		expect(asked).toContain(`m1/${n}`);
		expect(tokens.every((t) => t === 't')).toBe(true);
	});

	it('a PNG is drawn as a picture', async () => {
		files = [
			{ ...OLD, body: PNG, mime: 'image/png', name: 'pic.png', size: PNG.length, type: 'IMAGE' }
		];

		const screen = open('@drop/c1/m1/0');

		await expect
			.poll(
				() => {
					const img = screen.container.querySelector<HTMLImageElement>(
						'[data-testid=ask-picture-frame] img'
					);

					return img !== null && img.complete && img.naturalWidth === 1;
				},
				{ timeout: 20_000 }
			)
			.toBe(true);
	});

	it('a PDF is drawn on a canvas', async () => {
		const pdf = blankPdf(2);

		files = [
			{
				...OLD,
				body: await pdf.arrayBuffer(),
				mime: 'application/pdf',
				name: 'paper.pdf',
				size: pdf.size,
				type: 'PDF'
			}
		];

		const screen = open('@drop/c1/m1/0');

		await expect
			.poll(() => screen.container.querySelector('[data-testid=pdf-canvas]'), { timeout: 30_000 })
			.not.toBeNull();
	}, 60_000);

	it('an unknown binary says so and offers Save a copy', async () => {
		files = [{ ...OLD, body: 'x', name: 'blob.bin', size: 2 * 1024 * 1024, type: 'AUDIO' }];

		const screen = open('@drop/c1/m1/0');

		await expect
			.poll(() => screen.container.querySelector('[data-testid=file-take-out]'))
			.not.toBeNull();
		expect(screen.container.textContent).toContain('Use the Save a copy button');
	});

	it('a message or file that is not in this chat any more says so in true words', async () => {
		files = [NOTE];

		const screen = open('@drop/c1/gone/0');

		await expect
			.poll(() => screen.container.querySelector('[data-testid=side-file-missing]'))
			.not.toBeNull();
		expect(
			screen.container.querySelector('[data-testid=side-file-missing]')?.textContent
		).toContain('That file is not in this chat any more.');
		expect(asked).toEqual([]); // nothing was read: the list did not hold it
	});

	it('a tab id of another shape is refused, never fetched', async () => {
		files = [NOTE];

		const { parseDropId } = await import('#lib/services/chat-attachments.service.ts');

		for (const bad of [
			'@drop/c1/m1',
			'@drop/c1/m1/-1',
			'@drop/c1/m1/1.5',
			'@drop/c1/../0',
			'@drop/c1/m1/0/x',
			'@drop//m1/0',
			'@drop/c1/m 1/0',
			'@drop/c1/m1/00000',
			'@root/c1/m1/0'
		])
			expect(parseDropId(bad), bad).toBeNull();
		expect(parseDropId('@drop/c1/m-1_x/12')).toEqual({ chat: 'c1', index: 12, messageId: 'm-1_x' });
	});
});
