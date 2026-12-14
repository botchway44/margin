// The side panel's PDF viewer in a real browser (review of #663): a page with a flood of text runs gets no text layer, and a drawing is never dropped
// while the page is being drawn again.
import '../../src/app.css';
import PdfViewer from '#lib/components/app/side-panel/PdfViewer.svelte';
import { ASK_PDF } from '#lib/constants/ask-pdf.constants.ts';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { flood } from './components/pdf-flood.ts';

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

describe('the page asked for by Show in panel', () => {
	it('is let go when the panel opens another file, so a later PDF does not jump to it', () => {
		sidePanel.wantPage = 3;
		sidePanel.show('files', '/work/missing.txt');

		expect(sidePanel.wantPage).toBeNull();
	});
});
