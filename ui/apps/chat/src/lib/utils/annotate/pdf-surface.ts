/** A PDF (a file in Margin, or one attached to a chat) as a Mark up surface (docs/plans/annotate.md 5.2). One page is rendered at a time. */
import { type Loaded, type PagedSource,type Surface } from '#lib/stores/annotate.svelte.ts';
import { type Mark } from '#lib/utils/annotate/model.ts';
import { type PdfTextItem, textUnderMark } from '#lib/utils/annotate/pdf-page.ts';
import { cappedPdfScale, pdfDpiToScale } from '#lib/utils/pdf-dpi.ts';
import { hardenedPdfOptions } from '#lib/utils/pdf-options.ts';
import { loadPdfjs } from '#lib/utils/pdf-processing.ts';

export async function bytesFromUrl(url: string): Promise<ArrayBuffer> {
	const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });

	if (!response.ok) throw new Error(`The PDF could not be read (${response.status}).`);

	return response.arrayBuffer();
}

/** Opens the file with pdf.js and answers for any page: its picture and its text. Nothing but the page asked for is rendered. */
export async function openPdf(bytes: ArrayBuffer, dpi: number): Promise<PagedSource> {
	const pdfjs = await loadPdfjs();
	const doc = await pdfjs.getDocument(hardenedPdfOptions(bytes)).promise;
	const texts = new Map<number, Promise<{ items: PdfTextItem[]; width: number; height: number }>>();

	let closed = false;

	const text = (n: number) => {
		let found = texts.get(n);

		if (!found) {
			found = doc.getPage(n).then(async (page) => {
				const content = await page.getTextContent();
				const size = page.getViewport({ scale: 1 });

				return {
					height: size.height,
					items: content.items.flatMap((i) =>
						'str' in i ? [{ height: i.height, str: i.str, transform: i.transform, width: i.width }] : []
					),
					width: size.width
				};
			});
			texts.set(n, found);
		}

		return found;
	};

	return {
		close: () => {
			closed = true;
			void doc.destroy();
		},
		count: doc.numPages,
		render: async (n): Promise<Loaded> => {
			if (closed) throw new Error('This PDF was closed.');

			const page = await doc.getPage(n);
			// a huge page at a high dpi is drawn smaller, never asked of the browser as a canvas it cannot make
			const one = page.getViewport({ scale: 1 });
			const viewport = page.getViewport({ scale: cappedPdfScale(pdfDpiToScale(dpi), one.width, one.height) });
			const canvas = document.createElement('canvas');

			canvas.width = Math.round(viewport.width);
			canvas.height = Math.round(viewport.height);
			const ctx = canvas.getContext('2d');

			if (!ctx) throw new Error('This browser could not make a canvas to draw the page on.');

			await page.render({ canvas, canvasContext: ctx, viewport }).promise;

			const picture = await new Promise<Blob>((resolve, reject) =>
				canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not draw the page.'))), 'image/png')
			);

			return { height: canvas.height, picture, width: canvas.width };
		},
		textUnder: async (n: number, mark: Mark) => {
			const { height, items, width } = await text(n);

			return textUnderMark(items, { height, width }, mark);
		}
	};
}

export interface PdfSurfaceInput {
	/** the file name, shown and sent as the title */
	name: string;
	/** stable per file, so the marks come back when it is opened again */
	key: string;
	/** where it is from, in plain words: "a file in Margin" */
	kindLabel: string;
	source?: string;
	bytes: () => Promise<ArrayBuffer>;
	/** the picture's dpi (the "PDF dpi" setting, 108 by default) */
	dpi: number;
	startPage?: number;
}

export function pdfSurface(input: PdfSurfaceInput): Surface {
	let opened: Promise<PagedSource> | undefined;

	const open = () => (opened ??= input.bytes().then((b) => openPdf(b, input.dpi)));

	return {
		close: () => {
			const was = opened;

			opened = undefined;
			void was?.then((s) => s.close?.()).catch(() => undefined);
		},
		key: `pdf:${input.key}`,
		kind: 'pdf',
		kindLabel: input.kindLabel,
		load: async () => (await open()).render(input.startPage ?? 1),
		openPages: open,
		source: input.source ?? '',
		startPage: input.startPage ?? 1,
		title: input.name
	};
}
