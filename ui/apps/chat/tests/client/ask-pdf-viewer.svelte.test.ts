// The side panel's PDF viewer in a real browser (review of #663): a page with a flood of text runs gets no text layer, and a drawing is never dropped
// while the page is being drawn again.
import '../../src/app.css';
import { flood } from './components/pdf-flood.ts';
import AskFloatInput from '#lib/components/app/ask/AskFloatInput.svelte';
import PdfViewer from '#lib/components/app/side-panel/PdfViewer.svelte';
import { ASK_PDF } from '#lib/constants/ask-pdf.constants.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import * as pdfjs from 'pdfjs-dist';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const ask = { dpi: 150, name: 'flood.pdf', path: '/work/flood.pdf' };

async function until(check: () => boolean, ms = 30_000): Promise<void> {
	const end = Date.now() + ms;

	while (!check()) {
		if (Date.now() > end) throw new Error('timed out: ' + document.body.innerText.slice(0, 300) + ' | ' + document.body.innerHTML.slice(0, 700));

		await new Promise((r) => setTimeout(r, 50));
	}
}

describe('a page with more text runs than the cap', () => {
	it('builds no text layer, and says there is too much text to select', async () => {
		render(PdfViewer, { ask, bytes: async () => flood(ASK_PDF.MAX_TEXT_ITEMS + 200), markKey: 'k' });

		await until(() => document.querySelector('[data-testid=ask-pdf-no-text]') !== null);

		expect(document.querySelector('[data-testid=ask-pdf-no-text]')?.textContent).toContain('too much text');
		expect(document.querySelector('[data-testid=pdf-text]')?.children.length).toBe(0);
	}, 60_000);
});

describe('a flooded page is counted once per document (C-355)', () => {
	it('zooming does not read every text run of the page again', async () => {
		const probe = await pdfjs.getDocument({ data: new Uint8Array(flood(3)) }).promise;
		const spy = vi.spyOn(Object.getPrototypeOf(await probe.getPage(1)), 'getTextContent');

		try {
			render(PdfViewer, { ask, bytes: async () => flood(ASK_PDF.MAX_TEXT_ITEMS + 200), markKey: 'k2' });

			await until(() => document.querySelector('[data-testid=ask-pdf-no-text]') !== null);

			const before = spy.mock.calls.length;

			expect(before).toBeGreaterThan(0);

			document.querySelector<HTMLElement>('[data-testid=markup-zoom-in]')?.click();
			await until(() => document.querySelector('[data-testid=pdf-text]')?.getAttribute('data-ask-page') !== null);
			await new Promise((r) => setTimeout(r, 400));

			// the zoom drew the page again, and the text was not asked for again
			expect(spy.mock.calls.length).toBe(before);
			expect(document.querySelector('[data-testid=ask-pdf-no-text]')).not.toBeNull();
		} finally {
			spy.mockRestore();
		}
	}, 60_000);
});

describe('a drawing is never dropped while the page is drawn again (C-355)', () => {
	it('Add drawing in the middle of a re-render keeps the strokes and sends nothing; once drawn, it sends them', async () => {
		// no chat is open here, so what is asked waits in the new-chat box
		const cards = () => askStore.count('__new_chat__');
		const before = cards();

		render(PdfViewer, { ask, bytes: async () => flood(5), markKey: 'k3' });
		// no chat is open here: New chat would navigate
		const nav = vi.spyOn(conversationsStore, 'openNewChat').mockResolvedValue(undefined);

		render(AskFloatInput);

		await until(() => document.querySelector<HTMLButtonElement>('[data-testid=ask-tool-draw]')?.disabled === false);
		document.querySelector<HTMLElement>('[data-testid=ask-tool-draw]')?.click();
		await until(() => document.querySelector('[data-testid=ask-layer]') !== null);

		const layer = document.querySelector<HTMLElement>('[data-testid=ask-layer]') as HTMLElement;
		const r = layer.getBoundingClientRect();
		const fire = (type: string, x: number, y: number) =>
			layer.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: r.left + x, clientY: r.top + y, isPrimary: true, pointerId: 1, pointerType: 'mouse' }));

		fire('pointerdown', 20, 20);
		fire('pointermove', 60, 60);
		fire('pointerup', 100, 100);
		await until(() => document.querySelector('[data-testid=ask-draw-add]') !== null);

		// zoom, and press Add drawing before the page has been drawn again
		document.querySelector<HTMLElement>('[data-testid=markup-zoom-in]')?.click();
		await tick();
		document.querySelector<HTMLElement>('[data-testid=ask-draw-add]')?.click();
		await tick();

		expect(document.querySelector('[data-testid=pdf-text]')?.getAttribute('data-ask-page'), 'the page is being drawn again').toBeNull();
		expect(cards()).toBe(before);
		expect(document.querySelector('[data-testid=ask-draw-add]')).not.toBeNull();

		await until(() => document.querySelector('[data-testid=pdf-text]')?.getAttribute('data-ask-page') !== null);
		document.querySelector<HTMLElement>('[data-testid=ask-draw-add]')?.click();
		// the drawing waits for its comment in the small popover under the Add button; Enter adds it
		await until(() => document.querySelector('[data-testid=ask-float]') !== null);
		expect(cards()).toBe(before);
		document.querySelector<HTMLFormElement>('[data-testid=ask-float] form')?.requestSubmit();
		await until(() => cards() === before + 1);
		nav.mockRestore();
	}, 60_000);
});

describe('the page asked for by Show in panel', () => {
	it('is let go when the panel opens another file, so a later PDF does not jump to it', () => {
		sidePanel.wantPage = 3;
		sidePanel.show('files', '/work/missing.txt');

		expect(sidePanel.wantPage).toBeNull();
	});
});

describe('a PDF attached in a chat, in the viewer', () => {
	it('marks its text layer as an attachment, and a card made on it shows here as a marker', async () => {
		const key = 'attachment:m9:0:100';

		render(PdfViewer, { ask: { dpi: 150, from: 'attachment', name: 'report.pdf', path: key }, bytes: async () => flood(3), markKey: key });
		await until(() => document.querySelector('[data-testid=pdf-text]')?.getAttribute('data-ask-page') !== null);

		const layer = document.querySelector('[data-testid=pdf-text]');

		expect(layer?.getAttribute('data-ask-from')).toBe('attachment');
		expect(layer?.getAttribute('data-ask-where')).toBe(key);
	}, 60_000);
});
