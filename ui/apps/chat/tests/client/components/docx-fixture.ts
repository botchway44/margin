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

let crcTable: Uint32Array | null = null;

/** The CRC-32 a zip declares for a part. */
export function crc32(data: Uint8Array): number {
	if (!crcTable) {
		crcTable = new Uint32Array(256).map((_, n) => {
			let c = n;

			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;

			return c >>> 0;
		});
	}

	let c = 0xffffffff;

	for (const b of data) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);

	return (c ^ 0xffffffff) >>> 0;
}

export interface RawEntry {
	name: string;
	/** the bytes exactly as they sit in the file (already deflated for method 8) */
	stored: Uint8Array;
	method?: number;
	/** the size the zip DECLARES (it may lie) */
	size: number;
	/** the CRC the zip declares (it may lie) */
	crc: number;
}

/** A zip with every field under the test's control: lying sizes, two entries of one name, another method, a zip64 locator. */
export function zipRaw(entries: RawEntry[], options: { zip64Locator?: boolean } = {}): Uint8Array {
	const chunks: Uint8Array[] = [];
	const central: Uint8Array[] = [];

	let offset = 0;

	const u16 = (v: DataView, at: number, n: number) => v.setUint16(at, n, true);
	const u32 = (v: DataView, at: number, n: number) => v.setUint32(at, n, true);

	for (const e of entries) {
		const name = strToU8(e.name);
		const method = e.method ?? 8;
		const local = new Uint8Array(30 + name.length);
		const lv = new DataView(local.buffer);

		u32(lv, 0, 0x04034b50);
		u16(lv, 4, 20);
		u16(lv, 8, method);
		u32(lv, 14, e.crc);
		u32(lv, 18, e.stored.length);
		u32(lv, 22, e.size);
		u16(lv, 26, name.length);
		local.set(name, 30);

		const head = new Uint8Array(46 + name.length);
		const cv = new DataView(head.buffer);

		u32(cv, 0, 0x02014b50);
		u16(cv, 4, 20);
		u16(cv, 6, 20);
		u16(cv, 10, method);
		u32(cv, 16, e.crc);
		u32(cv, 20, e.stored.length);
		u32(cv, 24, e.size);
		u16(cv, 28, name.length);
		u32(cv, 42, offset);
		head.set(name, 46);
		chunks.push(local, e.stored);
		central.push(head);
		offset += local.length + e.stored.length;
	}

	const directory = central.reduce((n, c) => n + c.length, 0);
	const locator = options.zip64Locator ? 20 : 0;
	const end = new Uint8Array(locator + 22);
	const ev = new DataView(end.buffer);

	if (locator) u32(ev, 0, 0x07064b50);

	u32(ev, locator, 0x06054b50);
	u16(ev, locator + 8, entries.length);
	u16(ev, locator + 10, entries.length);
	u32(ev, locator + 12, directory);
	u32(ev, locator + 16, offset);

	const out = new Uint8Array(offset + directory + end.length);

	let at = 0;

	for (const part of [...chunks, ...central, end]) {
		out.set(part, at);
		at += part.length;
	}

	return out;
}
