// pdf.js loads on first use, with its worker as a file of its own: extracting a PDF's text
// and drawing its pages go through that load.
import { blankPdf } from './components/pdf-blank.ts';
import { convertPDFToImage, convertPDFToText, loadPdfjs } from '#lib/utils/pdf-processing.ts';
import { describe, expect, it, vi } from 'vitest';

/** A one-page PDF that shows `text`, with a correct cross-reference table. */
function pdfWithText(text: string): File {
	const stream = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
	];

	let body = '%PDF-1.4\n';

	const offsets: number[] = [];

	objects.forEach((object, i) => {
		offsets.push(body.length);
		body += `${i + 1} 0 obj\n${object}\nendobj\n`;
	});

	const xref = body.length;
	const entries = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`);

	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries.join('')}`;
	body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

	return new File([body], 'hello.pdf', { type: 'application/pdf' });
}

function imageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
	return new Promise((resolve, reject) => {
		const img = new Image();

		img.onload = () => resolve({ height: img.naturalHeight, width: img.naturalWidth });
		img.onerror = () => reject(new Error('Failed to decode the rendered PNG'));
		img.src = dataUrl;
	});
}

describe('pdf-processing', () => {
	it('draws no more than the page cap and says how many were left out (C-355)', async () => {
		const capped = vi.fn();
		const pages = await convertPDFToImage(blankPdf(5), 72, { maxPages: 3, onCapped: capped });

		expect(pages).toHaveLength(3);
		expect(capped).toHaveBeenCalledWith(5, 3);

		const all = vi.fn();

		expect(await convertPDFToImage(blankPdf(2), 72, { maxPages: 3, onCapped: all })).toHaveLength(2);
		expect(all).not.toHaveBeenCalled();
	});

	it('a total budget across pages stops early and says how many fit (review of #751)', async () => {
		const capped = vi.fn();
		const pages = await convertPDFToImage(blankPdf(5), 72, { maxTotalChars: 1, onCapped: capped });

		// the first page is always kept; the next would pass the budget
		expect(pages).toHaveLength(1);
		expect(capped).toHaveBeenCalledWith(5, 1);
	});

	it('the default cap is 50 pages', async () => {
		const pages = await convertPDFToImage(blankPdf(52), 72);

		expect(pages).toHaveLength(50);
	}, 60_000);

	it('a page that would be over the pixel cap is drawn smaller, not refused', async () => {
		// 14,400 points square at 108 DPI would be 21,600 px a side (466 MP)
		const pages = await convertPDFToImage(blankPdf(1, 14_400), 108);
		const size = await imageDimensions(pages[0]);

		expect(size.width * size.height).toBeLessThanOrEqual(36_000_000);
		expect(size.width).toBeGreaterThan(1000);
	}, 60_000);

	it('extracts the text of a PDF', async () => {
		const text = await convertPDFToText(pdfWithText('Hello from a PDF'));

		expect(text).toContain('Hello from a PDF');
	});

	it('draws each page of a PDF as a PNG', async () => {
		const pages = await convertPDFToImage(pdfWithText('Page one'));

		expect(pages).toHaveLength(1);
		expect(pages[0]).toMatch(/^data:image\/png;base64,/);
	});

	it('renders pages at the requested DPI', async () => {
		const onePage = pdfWithText('Page one');
		const atDefault = await convertPDFToImage(onePage);
		const at216 = await convertPDFToImage(onePage, 216);
		const at72 = await convertPDFToImage(onePage, 72);

		expect(atDefault[0]).toMatch(/^data:image\/png;base64,/);

		const defaultSize = await imageDimensions(atDefault[0]);
		const highSize = await imageDimensions(at216[0]);
		const lowSize = await imageDimensions(at72[0]);

		// the fixture page is 612 x 792 PDF points, so 72 DPI is 1:1
		expect(lowSize.width).toBe(612);
		expect(lowSize.height).toBe(792);
		// 216 DPI is 2x the scale the default (108) renders at
		expect(highSize.width).toBeCloseTo(defaultSize.width * 2, 0);
		expect(highSize.height).toBeCloseTo(defaultSize.height * 2, 0);
	});

	it('clamps an out-of-range DPI instead of rendering it', async () => {
		const pages = await convertPDFToImage(pdfWithText('Page one'), 10);
		const size = await imageDimensions(pages[0]);

		// 10 DPI clamps to 72, the 1:1 scale
		expect(size.width).toBe(612);
	});
});

describe('the PDF is let go when the work is done (the worker would otherwise stay)', () => {
	it('closes the document after its text and after its page pictures', async () => {
		const pdfjs = await loadPdfjs();
		const probe = await pdfjs.getDocument({ data: new Uint8Array(await pdfWithText('probe').arrayBuffer()) }).promise;
		const destroy = vi.spyOn(Object.getPrototypeOf(probe), 'destroy');

		await probe.destroy();
		destroy.mockClear();

		await convertPDFToText(pdfWithText('Hello'));
		expect(destroy).toHaveBeenCalledTimes(1);

		await convertPDFToImage(pdfWithText('Hello'));
		expect(destroy).toHaveBeenCalledTimes(2);
		destroy.mockRestore();
	});
});
