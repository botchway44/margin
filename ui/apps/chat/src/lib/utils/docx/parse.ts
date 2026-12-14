/**
 * The words of a Word file (docs/plans/select-and-ask.md 3.7, S5). Reads `word/document.xml` with the browser's own XML parser (which loads nothing) and
 * builds a small list of plain-text paragraphs. Nothing here makes HTML: the viewer draws these strings as text nodes only.
 *
 * Kept: paragraphs (one line each: tabs and line breaks become spaces), headings, list items, table cells, inserted text, the words of a link with its address
 * after them as text (web and mail addresses only). Never read or drawn: pictures, drawings, embedded objects and the words in their text boxes, deleted text,
 * field codes, styles, anything else. A file with a DOCTYPE or an entity is refused (the way a small XML file grows into a huge one), and so is nesting that no
 * real document has.
 */
import { ASK_DOCX } from '#lib/constants/ask-docx.constants.ts';
import { readDocxParts } from '#lib/utils/docx/zip.ts';
import { cpLength, cpSlice, sanitizePinText } from '#lib/utils/pins-block.ts';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WEB_OR_MAIL = /^(https?:\/\/|mailto:)/i;

export interface DocxPara {
	/** counted from 1 over the paragraphs that have words, in the order of the page */
	n: number;
	/** one line of plain words */
	text: string;
	/** 1 to 6 for a heading */
	level?: number;
	list?: boolean;
}

export type DocxBlock = { kind: 'p'; para: DocxPara } | { kind: 'table'; rows: DocxPara[][][] };

export interface DocxDoc {
	blocks: DocxBlock[];
	/** every paragraph in order (the blocks hold the same objects) */
	paragraphs: DocxPara[];
	/** pictures, drawings and embedded objects that are not drawn */
	pictures: number;
	/** the file had more than the caps allow, so the rest is not shown */
	cut: boolean;
}

export type DocxResult =
	| { ok: true; doc: DocxDoc }
	| { ok: false; reason: 'not-docx' | 'too-big' | 'bad' };

class Bad extends Error {}

class TooBig extends Error {}

/**
 * True when the text holds more than `max` ELEMENTS: counted with a plain scan of the opening tags (a closing tag `</`, a processing instruction `<?` and a
 * comment or declaration `<!` build no element), before the browser builds an element for each of them. So a very long real document is cut and said so, not refused.
 */
function elementsOver(text: string, max: number): boolean {
	let n = 0;

	for (let at = text.indexOf('<'); at !== -1; at = text.indexOf('<', at + 1)) {
		const next = text.charCodeAt(at + 1);

		// '/' 47, '?' 63, '!' 33
		if (next === 47 || next === 63 || next === 33) continue;

		if (++n > max) return true;
	}

	return false;
}

interface Ctx {
	paragraphs: DocxPara[];
	chars: number;
	pictures: number;
	cut: boolean;
	/** rows and cells met, against `MAX_CELLS` */
	cells: number;
	/** a row had more columns than are kept */
	wide: boolean;
	links: Map<string, string>;
}

const isW = (el: Element, name: string) => el.namespaceURI === W && el.localName === name;
const valOf = (el: Element | undefined) =>
	el?.getAttributeNS(W, 'val') ?? el?.getAttribute('w:val') ?? '';
const kids = (el: Element, name: string) => [...el.children].filter((c) => isW(c, name));

function parseXml(text: string): Element {
	if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Bad();

	if (elementsOver(text, ASK_DOCX.MAX_ELEMENTS)) throw new TooBig();

	const xml = new DOMParser().parseFromString(text, 'application/xml');
	const root = xml.documentElement;

	if (!root || xml.getElementsByTagName('parsererror').length > 0) throw new Bad();

	return root;
}

/** Hyperlink targets by relationship id: only the ones that point out to the web or to a mail address, as text. Never fetched. */
function readLinks(rels: string): Map<string, string> {
	const out = new Map<string, string>();

	if (!rels.trim()) return out;

	for (const rel of parseXml(rels).getElementsByTagName('Relationship')) {
		const target = rel.getAttribute('Target') ?? '';

		if (
			rel.getAttribute('TargetMode') === 'External' &&
			/\/hyperlink$/.test(rel.getAttribute('Type') ?? '') &&
			WEB_OR_MAIL.test(target)
		) {
			const id = rel.getAttribute('Id');

			if (id) out.set(id, sanitizePinText(target, ASK_DOCX.MAX_ADDRESS));
		}
	}

	return out;
}

function inline(el: Element, ctx: Ctx, depth: number): string {
	if (depth > ASK_DOCX.MAX_DEPTH) throw new Bad();

	let out = '';

	for (const child of el.children) {
		if (child.localName === 'AlternateContent') {
			ctx.pictures++;

			continue;
		}

		if (child.namespaceURI !== W) continue;

		switch (child.localName) {
			case 't':
				out += child.textContent ?? '';

				break;
			case 'tab':
			case 'br':
			case 'cr':
				out += ' ';

				break;
			case 'noBreakHyphen':
				out += '-';

				break;
			case 'drawing':
			case 'pict':
			case 'object':
				ctx.pictures++;

				break;
			case 'hyperlink': {
				const words = inline(child, ctx, depth + 1);
				const address = ctx.links.get(child.getAttributeNS(R, 'id') ?? '');

				out += address && words.trim() !== address ? `${words} [${address}]` : words;

				break;
			}
			case 'r':
			case 'ins':
			case 'moveTo':
			case 'smartTag':
			case 'fldSimple':
			case 'sdtContent':
				out += inline(child, ctx, depth + 1);

				break;
			case 'sdt':
				for (const content of kids(child, 'sdtContent')) out += inline(content, ctx, depth + 1);

				break;
			default:
				break; // deleted text, field codes, properties, bookmarks, proofing marks: not words
		}
	}

	return out;
}

function levelOf(p: Element): number | undefined {
	const props = kids(p, 'pPr')[0];

	if (!props) return undefined;

	const style = valOf(kids(props, 'pStyle')[0]);
	const heading = /^heading\s*([1-9])$/i.exec(style);

	if (heading) return Math.min(6, Number(heading[1]));

	if (/^title$/i.test(style)) return 1;

	const outline = kids(props, 'outlineLvl')[0];
	const level = outline ? Number(valOf(outline)) : NaN;

	return Number.isInteger(level) && level >= 0 && level <= 8 ? Math.min(6, level + 1) : undefined;
}

function isListItem(p: Element): boolean {
	const props = kids(p, 'pPr')[0];
	const num = props ? kids(props, 'numPr')[0] : undefined;
	const id = num ? valOf(kids(num, 'numId')[0]) : '';

	return id !== '' && id !== '0';
}

function addParagraph(p: Element, ctx: Ctx, depth: number): DocxPara | null {
	if (ctx.cut) return null;

	const clipped = sanitizePinText(inline(p, ctx, depth), ASK_DOCX.MAX_PARAGRAPH_CHARS + 1);

	if (!clipped) return null;

	if (ctx.paragraphs.length >= ASK_DOCX.MAX_PARAGRAPHS) {
		ctx.cut = true;

		return null;
	}

	const tooLong = cpLength(clipped) > ASK_DOCX.MAX_PARAGRAPH_CHARS;
	const text = tooLong ? cpSlice(clipped, ASK_DOCX.MAX_PARAGRAPH_CHARS) : clipped;

	if (ctx.chars + text.length > ASK_DOCX.MAX_TEXT_CHARS) {
		ctx.cut = true;

		return null;
	}

	ctx.chars += text.length;

	if (tooLong) ctx.cut = true;

	const level = levelOf(p);
	const para: DocxPara = {
		n: ctx.paragraphs.length + 1,
		text,
		...(level ? { level } : {}),
		...(isListItem(p) ? { list: true } : {})
	};

	ctx.paragraphs.push(para);

	return para;
}

/** A table's rows: every row and every cell is counted against the budget, a row keeps at most `MAX_COLUMNS` cells, empty cells at its end and rows with nothing in them are dropped. */
function tableRows(table: Element, ctx: Ctx, depth: number): DocxPara[][][] {
	const rows: DocxPara[][][] = [];

	for (const tr of table.children) {
		if (ctx.cut) break;

		if (!isW(tr, 'tr')) continue;

		if (++ctx.cells > ASK_DOCX.MAX_CELLS) {
			ctx.cut = true;

			break;
		}

		const row: DocxPara[][] = [];

		for (const tc of tr.children) {
			if (ctx.cut) break;

			if (!isW(tc, 'tc')) continue;

			if (++ctx.cells > ASK_DOCX.MAX_CELLS) {
				ctx.cut = true;

				break;
			}

			if (row.length >= ASK_DOCX.MAX_COLUMNS) {
				// the rest of this row is not shown; the rest of the document still is
				ctx.wide = true;

				break;
			}

			row.push(flat(walk(tc, ctx, depth + 1)));
		}

		while (row.length > 0 && row[row.length - 1].length === 0) row.pop();

		if (row.length > 0) rows.push(row);
	}

	return rows;
}

const flat = (blocks: DocxBlock[]): DocxPara[] =>
	blocks.flatMap((b) => (b.kind === 'p' ? [b.para] : b.rows.flat(2)));

function walk(parent: Element, ctx: Ctx, depth: number): DocxBlock[] {
	if (depth > ASK_DOCX.MAX_DEPTH) throw new Bad();

	const out: DocxBlock[] = [];

	for (const el of parent.children) {
		if (ctx.cut) break;

		if (el.namespaceURI !== W) continue;

		if (isW(el, 'p')) {
			const para = addParagraph(el, ctx, depth);

			if (para) out.push({ kind: 'p', para });
		} else if (isW(el, 'tbl')) {
			const rows = tableRows(el, ctx, depth);

			if (rows.length > 0) out.push({ kind: 'table', rows });
		} else if (isW(el, 'sdt')) {
			for (const content of kids(el, 'sdtContent')) out.push(...walk(content, ctx, depth + 1));
		} else if (
			isW(el, 'sdtContent') ||
			isW(el, 'ins') ||
			isW(el, 'moveTo') ||
			isW(el, 'customXml') ||
			isW(el, 'smartTag')
		) {
			out.push(...walk(el, ctx, depth + 1));
		}
	}

	return out;
}

/** The words of a .docx as paragraphs, or why the file cannot be shown. Never throws. */
export function parseDocx(bytes: Uint8Array): DocxResult {
	const parts = readDocxParts(bytes);

	if (!parts.ok) return parts;

	try {
		const root = parseXml(parts.document);
		const body = isW(root, 'document') ? kids(root, 'body')[0] : undefined;

		if (!body) return { ok: false, reason: 'bad' };

		const ctx: Ctx = {
			cells: 0,
			chars: 0,
			cut: false,
			links: readLinks(parts.rels),
			paragraphs: [],
			pictures: 0,
			wide: false
		};
		const blocks = walk(body, ctx, 0);

		return {
			doc: { blocks, cut: ctx.cut || ctx.wide, paragraphs: ctx.paragraphs, pictures: ctx.pictures },
			ok: true
		};
	} catch (error) {
		// a refusal (`Bad`, `TooBig`), or a part the browser could not read: either way the file is not shown
		return { ok: false, reason: error instanceof TooBig ? 'too-big' : 'bad' };
	}
}
