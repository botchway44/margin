/**
 * The text copy of a downloaded PDF (C-359, docs/plans/browser-downloads.md point 8): made by the page with pdf.js (opened with the hardened options of utils/pdf-options.ts),
 * one "Page N" heading for each page, at most 200 pages and 2 MB of text, starting with the file's size and page count. Only the words of the text layer: never the metadata,
 * links or scripts. The store keeps it next to the PDF as `<name>.txt`; a read of it goes through the fence like the PDF itself.
 */
import { sizeWords } from './project-files';

export const PDF_TEXT_LIMITS = { MAX_CHARS: 2_000_000, MAX_PAGES: 200 } as const;

interface PdfPageLike {
	getTextContent(): Promise<{ items: ReadonlyArray<{ str?: string } | object> }>;
}

export interface PdfDocLike {
	numPages: number;
	getPage(number: number): Promise<PdfPageLike>;
	destroy(): Promise<void> | void;
}

const wordsOf = (items: ReadonlyArray<{ str?: string } | object>) =>
	items
		.map((i) => ('str' in i && typeof i.str === 'string' ? i.str : ''))
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();

export async function pdfTextCopy(doc: PdfDocLike, name: string, size: number): Promise<string> {
	const total = doc.numPages;
	const parts = [`Text copy of ${name} (${sizeWords(size)}). ${total} ${total === 1 ? 'page' : 'pages'}.`];

	let used = parts[0].length;
	let done = 0;

	try {
		for (let n = 1; n <= Math.min(total, PDF_TEXT_LIMITS.MAX_PAGES); n++) {
			const words = wordsOf((await (await doc.getPage(n)).getTextContent()).items);
			const page = `\nPage ${n}\n${words || '(no text on this page)'}`;

			if (used + page.length > PDF_TEXT_LIMITS.MAX_CHARS) break;

			parts.push(page);
			used += page.length;
			done = n;
		}
	} finally {
		await doc.destroy();
	}

	if (done < total) parts.push(`\n[cut off: only the first ${done} of ${total} pages are copied]`);

	return parts.join('\n');
}
