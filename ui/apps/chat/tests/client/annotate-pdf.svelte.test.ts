import { openPdf } from '#lib/utils/annotate/pdf-surface.ts';
import type { Mark } from '#lib/utils/annotate/model.ts';
import { describe, expect, it } from 'vitest';
import pdfUrl from '../stories/fixtures/assets/example.pdf?url';

const titleBox = (page: number): Mark => ({
	a: { x: 220 / 612, y: 1 - 690 / 792 },
	b: { x: 400 / 612, y: 1 - 664 / 792 },
	id: 'm',
	kind: 'box',
	note: '',
	page
});

describe('a PDF as a Mark up surface (real pdf.js, real canvas)', () => {
	it('opens the 3-page fixture, draws page 2 at 108 dpi and reads the title under a box on page 1', async () => {
		const bytes = await (await fetch(pdfUrl)).arrayBuffer();
		const source = await openPdf(bytes, 108);

		expect(source.count).toBe(3);

		const page2 = await source.render(2);

		// 612 x 792 points at 1.5
		expect([page2.width, page2.height]).toEqual([918, 1188]);
		expect(page2.picture.type).toBe('image/png');
		expect(page2.picture.size).toBeGreaterThan(1000);

		// the reading comes from the PDF's own text layer, the same box on another page reads another page's text
		expect(await source.textUnder(1, titleBox(1))).toBe('USENIX Example Paper');
		expect(await source.textUnder(2, titleBox(2))).not.toContain('USENIX');
	});

	it('the same file can be opened again with its bytes intact (pdf.js must not take the caller\'s copy)', async () => {
		const bytes = await (await fetch(pdfUrl)).arrayBuffer();

		await openPdf(bytes, 108);
		expect(bytes.byteLength).toBeGreaterThan(0);
	});
});
