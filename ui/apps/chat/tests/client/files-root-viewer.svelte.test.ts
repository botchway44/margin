// A file of an attached folder opens in the SAME viewers as a chat's own file (C-497 S3 fix): a dotfile (`.env`, `.github/x`), a PNG and a PDF are drawn by the viewer itself, not only given a tab id.
import '../../src/app.css';
import { blankPdf } from './components/pdf-blank.ts';
import FileViewer from '#lib/components/app/side-panel/FileViewer.svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';

const KEY = 'a1b2c3d4e5f60718';
// a 1x1 transparent PNG
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

let served: Record<string, { body: BlobPart; type: string }> = {};
let asked: string[] = [];

beforeEach(() => {
	asked = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: string) => {
			const url = new URL(input);

			if (url.pathname === '/api/ui-token') return new Response(JSON.stringify({ token: 't' }));

			const rel = url.searchParams.get('path') ?? '';

			asked.push(`${url.pathname.split('/').pop()}|${url.searchParams.get('root')}|${rel}`);

			const one = served[rel];

			return one === undefined ? new Response('{}', { status: 404 }) : new Response(one.body, { headers: { 'content-type': one.type } });
		})
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
	cleanup();
});

async function until(check: () => boolean, ms = 20_000): Promise<void> {
	const end = Date.now() + ms;

	while (!check()) {
		if (Date.now() > end) throw new Error('timed out: ' + document.body.innerHTML.slice(0, 600));

		await new Promise((r) => setTimeout(r, 30));
	}
}

const row = (rel: string, kind: 'image' | 'other' | 'code', size: number) => ({ kind, modified: 1, name: rel.split('/').pop() ?? rel, path: `@root/c1/${KEY}/${rel}`, preview: '', rel, size });

describe('a file of an attached folder is drawn by the viewer', () => {
	it('a dotfile (.env) shows its words', async () => {
		served = { '.env': { body: 'SECRET_NAME=value\n', type: 'text/plain' } };
		render(FileViewer, { file: row('.env', 'other', 17), onback: () => {} });
		await until(() => (document.querySelector('[data-testid=asktext-view]')?.textContent ?? '').includes('SECRET_NAME=value'));
		expect(asked).toContain(`rootfile|${KEY}|.env`);
	});

	it('a file inside a dot folder (docs/.github/x.yml) is read by its real path', async () => {
		served = { 'docs/.github/x.yml': { body: 'on: push\n', type: 'text/plain' } };
		render(FileViewer, { file: row('docs/.github/x.yml', 'code', 9), onback: () => {} });
		await until(() => (document.querySelector('[data-testid=asktext-view]')?.textContent ?? '').includes('on: push'));
		expect(asked).toContain(`rootfile|${KEY}|docs/.github/x.yml`);
	});

	it('a PNG is drawn as a picture whose pixels came through the page token', async () => {
		served = { 'pic.png': { body: PNG, type: 'image/png' } };
		render(FileViewer, { file: row('pic.png', 'image', PNG.length), onback: () => {} });
		await until(() => {
			const img = document.querySelector<HTMLImageElement>('[data-testid=ask-picture-frame] img');

			return img !== null && img.complete && img.naturalWidth === 1;
		});
		expect(asked).toContain(`rootfile|${KEY}|pic.png`);
	});

	it('a PDF is drawn on a canvas, page by page', async () => {
		const pdf = blankPdf(2);

		served = { 'paper.pdf': { body: await pdf.arrayBuffer(), type: 'application/pdf' } };
		render(FileViewer, { file: { ...row('paper.pdf', 'other', pdf.size), name: 'paper.pdf' }, onback: () => {} });
		await until(() => document.querySelector('[data-testid=pdf-canvas]') !== null);
		expect(document.querySelector('[data-testid=pdf-too-big]')).toBeNull();
		expect(asked).toContain(`rootfile|${KEY}|paper.pdf`);
	}, 60_000);

	it('a file over 10 MB has no Save a copy button (the store serves 10 MB at most) and says where to open it', async () => {
		served = {};
		render(FileViewer, { file: row('big.bin', 'other', 11 * 1024 * 1024), onback: () => {} });
		await until(() => document.body.textContent?.includes('over 10 MB') === true);
		expect(document.querySelector('[data-testid=file-take-out]')).toBeNull();
		expect(document.body.textContent).toContain('open it from Finder');
	});

	it('a smaller binary file keeps the button', async () => {
		served = {};
		render(FileViewer, { file: row('small.bin', 'other', 2 * 1024 * 1024), onback: () => {} });
		await until(() => document.querySelector('[data-testid=file-take-out]') !== null);
	});
});
