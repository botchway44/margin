import { pdfTextCopy } from '#lib/utils/pdf-text-copy.ts';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';

const FIXTURE = new URL('../stories/fixtures/assets/ask-report.pdf', import.meta.url);
const open = () => pdfjs.getDocument({ data: new Uint8Array(readFileSync(FIXTURE)), isEvalSupported: false }).promise;

describe('the text copy of a downloaded PDF (C-359)', () => {
	it('starts with its size and pages, gives each page its own number, and says which page has no text', async () => {
		const text = await pdfTextCopy(await open(), 'ask-report.pdf', 3000);

		expect(text.split('\n')[0]).toBe('Text copy of ask-report.pdf (2.9 KB). 3 pages.');
		expect(text).toContain('Page 1');
		expect(text).toContain('Total 1,240.00');
		expect(text).toContain('Page 2');
		expect(text).toContain('Rent 800.00');
		expect(text).toMatch(/Page 3\n\(no text on this page\)/);
	});

	it('copies the words only: not the metadata, the link or the script', async () => {
		const text = await pdfTextCopy(await open(), 'ask-report.pdf', 3000);

		expect(text).not.toContain('ATTACKER-AUTHOR');
		expect(text).not.toContain('evil.example');
		expect(text).not.toContain('evil-js');
	});

	it('stops at the page limit and the character limit, and says so', async () => {
		const fake = {
			destroy: () => undefined,
			getPage: async () => ({ getTextContent: async () => ({ items: [{ str: 'x'.repeat(9000) }] }) }),
			numPages: 500
		};
		const text = await pdfTextCopy(fake, 'big.pdf', 1);

		expect(text.length).toBeLessThan(2_100_000);
		expect(text).toMatch(/\[cut off: .* of 500 pages/);
	});
});
