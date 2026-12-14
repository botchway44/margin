// Word files made here, from nothing but text (no binary fixture in the repo): the smallest valid .docx, and the hostile ones the viewer must survive.
import { strToU8, type Zippable, zipSync } from 'fflate';

const W =
	'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

export const esc = (text: string) =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A paragraph of one run; `style` is a paragraph style id ("Heading1"). */
export const p = (text: string, style?: string) =>
	`<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;

export const documentXml = (body: string) =>
	`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}</w:body></w:document>`;

export interface DocxOptions {
	/** word/_rels/document.xml.rels */
	rels?: string;
	/** more entries (name: bytes) */
	extra?: Zippable;
}

/** A .docx: [Content_Types].xml plus word/document.xml (and any extra entries). */
export function docx(body: string, options: DocxOptions = {}): Uint8Array {
	return zipSync({
		'[Content_Types].xml': strToU8(
			'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'
		),
		'word/document.xml': strToU8(documentXml(body)),
		...(options.rels ? { 'word/_rels/document.xml.rels': strToU8(options.rels) } : {}),
		...options.extra
	});
}

export const rels = (items: { id: string; target: string; type: string; external?: boolean }[]) =>
	`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
		.map(
			(i) =>
				`<Relationship Id="${i.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${i.type}" Target="${esc(i.target)}"${i.external ? ' TargetMode="External"' : ''}/>`
		)
		.join('')}</Relationships>`;

/** A paragraph whose one run sits inside a hyperlink to `id`. */
export const link = (id: string, text: string) =>
	`<w:p><w:hyperlink r:id="${id}"><w:r><w:t>${esc(text)}</w:t></w:r></w:hyperlink></w:p>`;

/** A budget letter: a heading, two paragraphs under it, a second heading and one more paragraph. */
export const letter = () =>
	docx(
		p('Plan', 'Heading1') +
			p('This is the introduction.') +
			p('Budget', 'Heading2') +
			p('Rent: 1,240.00') +
			p('Utilities: 310.50') +
			p('Later', 'Heading2') +
			p('The end.')
	);
