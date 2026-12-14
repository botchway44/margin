/**
 * A picture is looked at BEFORE the browser is asked to decode it (docs/plans/select-and-ask.md 3.6, 7). The size a picture says it has is in its first bytes
 * (PNG, JPEG, GIF, WebP) so a small file that claims to be tens of thousands of pixels wide (a decompression bomb) is refused without decoding a pixel. Pure:
 * bytes in, a verdict out, so every cap is tested without a page.
 */
import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';

export type PictureType = 'png' | 'jpeg' | 'gif' | 'webp' | 'svg';

export interface PictureInfo {
	type: PictureType;
	/** pixels; 0 for an SVG, which has no size of its own until it is drawn */
	width: number;
	height: number;
	/** more than one frame: the cut draws the first frame, one still */
	animated: boolean;
	/** an SVG that holds pictures, links or a size set by style: not opened at all */
	unsafe?: boolean;
}

export type PictureRefusal = 'too-big' | 'too-many-pixels' | 'unreadable' | 'unsafe-svg';

export const PICTURE_REFUSAL_TEXT: Record<PictureRefusal, string> = {
	'too-big': 'This picture is too big to ask about.',
	'too-many-pixels': 'This picture has too many pixels to ask about.',
	'unsafe-svg': 'This SVG holds pictures, outside links or a size Margin cannot check, so it is not opened.',
	unreadable: 'This is not a picture Margin can read, or its size could not be found.'
};

const ascii = (b: Uint8Array, at: number, text: string) => text.length + at <= b.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
const be32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const be16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const le16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const le24 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);

function png(b: Uint8Array): PictureInfo | null {
	if (b.length < 24 || !ascii(b, 12, 'IHDR')) return null;

	// the header's size, and every animation frame's (fcTL: width, height, then the offset): a frame bigger than the header is a lie to be counted, not trusted
	let animated = false;
	let width = be32(b, 16);
	let height = be32(b, 20);

	for (let at = 8; at + 8 <= b.length; ) {
		const size = be32(b, at);

		if (ascii(b, at + 4, 'acTL')) animated = true;

		if (ascii(b, at + 4, 'fcTL') && at + 8 + 20 <= b.length) {
			width = Math.max(width, be32(b, at + 12) + be32(b, at + 20));
			height = Math.max(height, be32(b, at + 16) + be32(b, at + 24));
		}

		at += 12 + size;
	}

	return { animated, height, type: 'png', width };
}

function jpeg(b: Uint8Array): PictureInfo | null {
	for (let at = 2; at + 4 <= b.length; ) {
		if (b[at] !== 0xff) return null;

		const marker = b[at + 1];

		if (marker === 0xff) {
			at += 1;

			continue;
		}

		// markers with no length (TEM, and the restarts RST0-7) are skipped as the decoder does, so a size marker "inside" a segment cannot be faked
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
			at += 2;

			continue;
		}

		// start of frame (not the tables 0xc4, 0xc8 and 0xcc that share the range): precision, height, width
		if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
			return at + 9 <= b.length ? { animated: false, height: be16(b, at + 5), type: 'jpeg', width: be16(b, at + 7) } : null;

		at += 2 + be16(b, at + 2);
	}

	return null;
}

function gif(b: Uint8Array): PictureInfo | null {
	if (b.length < 13) return null;

	// the browser grows the picture to fit its first frame, so the size is the larger of the screen and that frame (its offset and its size)
	let at = 13 + (b[10] & 0x80 ? 3 * 2 ** ((b[10] & 7) + 1) : 0);

	while (at < b.length) {
		if (b[at] === 0x21) {
			// an extension: its label, then blocks of bytes up to a block of none
			at += 2;

			while (at < b.length && b[at] !== 0) at += b[at] + 1;

			at += 1;
		} else if (b[at] === 0x2c) {
			if (at + 10 > b.length) return null;

			// two graphic-control blocks (0x21 0xf9 0x04) is two frames
			let blocks = 0;

			for (let i = 13; i + 2 < b.length; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 0x04) blocks++;

			return { animated: blocks > 1, height: Math.max(le16(b, 8), le16(b, at + 3) + le16(b, at + 7)), type: 'gif', width: Math.max(le16(b, 6), le16(b, at + 1) + le16(b, at + 5)) };
		} else return null;
	}

	return null;
}

function webp(b: Uint8Array): PictureInfo | null {
	if (b.length < 25) return null;

	// every chunk: the canvas (VP8X), a still's own size (VP8 and VP8L), an animation frame's offset and size (ANMF). The largest counts.
	let width = 0;
	let height = 0;
	let found = false;
	const animated = ascii(b, 12, 'VP8X') && b.length > 20 && (b[20] & 2) !== 0;

	for (let at = 12; at + 8 <= b.length; ) {
		const size = b[at + 4] | (b[at + 5] << 8) | (b[at + 6] << 16) | (b[at + 7] << 24);
		const data = at + 8;

		if (ascii(b, at, 'VP8X') && data + 10 <= b.length) {
			width = Math.max(width, le24(b, data + 4) + 1);
			height = Math.max(height, le24(b, data + 7) + 1);
			found = true;
		} else if (ascii(b, at, 'VP8 ') && data + 10 <= b.length && b[data + 3] === 0x9d && b[data + 4] === 0x01 && b[data + 5] === 0x2a) {
			width = Math.max(width, le16(b, data + 6) & 0x3fff);
			height = Math.max(height, le16(b, data + 8) & 0x3fff);
			found = true;
		} else if (ascii(b, at, 'VP8L') && data + 5 <= b.length && b[data] === 0x2f) {
			const bits = (b[data + 1] | (b[data + 2] << 8) | (b[data + 3] << 16) | (b[data + 4] << 24)) >>> 0;

			width = Math.max(width, (bits & 0x3fff) + 1);
			height = Math.max(height, ((bits >>> 14) & 0x3fff) + 1);
			found = true;
		} else if (ascii(b, at, 'ANMF') && data + 12 <= b.length) {
			width = Math.max(width, le24(b, data) * 2 + le24(b, data + 6) + 1);
			height = Math.max(height, le24(b, data + 3) * 2 + le24(b, data + 9) + 1);
			found = true;
		}

		if (size < 0 || data + size > b.length) break;

		at = data + size + (size & 1);
	}

	return found ? { animated, height, type: 'webp', width } : null;
}

const LENGTH = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|pt|pc|in|cm|mm|em|ex|%)?\s*$/;
const TO_PX: Record<string, number> = { cm: 96 / 2.54, em: 16, ex: 8, in: 96, mm: 96 / 25.4, pc: 16, pt: 4 / 3, px: 1 };

/** A length in pixels: 0 for a percent (it follows the viewBox), null for anything this does not understand. */
function lengthPx(value: string | undefined): number | null {
	if (value === undefined) return 0;

	const m = LENGTH.exec(value);

	if (!m) return null;

	if (m[2] === '%') return 0;

	const n = Math.ceil(Math.abs(Number(m[1])) * (TO_PX[m[2] ?? 'px'] ?? 1));

	return Number.isNaN(n) ? null : n;
}

const isSpace = (c: string | undefined) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';

/** The root <svg> tag's attributes, found the way an XML reader finds it: past the declaration, comments, processing instructions, CDATA and the DOCTYPE (with its quotes and brackets), and with quotes honoured inside the tag. null when the first real tag is not an svg. */
function svgRoot(text: string): Record<string, string> | null {
	let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;

	for (;;) {
		while (isSpace(text[i])) i++;

		if (text.startsWith('<?', i)) {
			const j = text.indexOf('?>', i + 2);

			if (j < 0) return null;

			i = j + 2;
		} else if (text.startsWith('<!--', i)) {
			const j = text.indexOf('-->', i + 4);

			if (j < 0) return null;

			i = j + 3;
		} else if (text.startsWith('<![CDATA[', i)) {
			const j = text.indexOf(']]>', i);

			if (j < 0) return null;

			i = j + 3;
		} else if (text.startsWith('<!', i)) {
			let quote = '';
			let subset = false;

			for (i += 2; i < text.length; i++) {
				const c = text[i];

				if (quote) {
					if (c === quote) quote = '';
				} else if (c === '"' || c === "'") quote = c;
				else if (c === '[') subset = true;
				else if (c === ']') subset = false;
				else if (c === '>' && !subset) break;
			}

			if (i >= text.length) return null;

			i++;
		} else break;
	}

	if (!/^<svg[\s/>]/i.test(text.slice(i, i + 5))) return null;

	const attrs: Record<string, string> = {};

	for (i += 4; i < text.length; ) {
		while (isSpace(text[i])) i++;

		if (text[i] === '>' || text.startsWith('/>', i)) return attrs;

		const start = i;

		while (i < text.length && !isSpace(text[i]) && text[i] !== '=' && text[i] !== '>' && text[i] !== '/') i++;

		const name = text.slice(start, i).toLowerCase();

		if (i === start) i++;

		while (isSpace(text[i])) i++;

		let value = '';

		if (text[i] === '=') {
			i++;

			while (isSpace(text[i])) i++;

			const q = text[i];

			if (q === '"' || q === "'") {
				const end = text.indexOf(q, i + 1);

				if (end < 0) return null;

				value = text.slice(i + 1, end);
				i = end + 1;
			} else {
				const from = i;

				while (i < text.length && !isSpace(text[i]) && text[i] !== '>') i++;

				value = text.slice(from, i);
			}
		}

		if (name && !(name in attrs)) attrs[name] = value;
	}

	return null;
}

/** Anything in an SVG that fetches or hides a picture: an embedded picture of any kind, an image or foreignObject element, an outside address, an @import, or a custom entity. */
const SVG_OUTSIDE = /<image\b|<feImage\b|<foreignObject\b|data:|@import|<!ENTITY/i;

function svgHoldsOutsideThings(text: string): boolean {
	if (SVG_OUTSIDE.test(text)) return true;

	// an address that is not "#something" in the same file (href, xlink:href, url())
	for (const m of text.matchAll(/href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
		const value = (m[1] ?? m[2] ?? m[3] ?? '').trim();

		if (!value.startsWith('#') || value.includes('&')) return true;
	}

	return /url\(\s*(?!["']?\s*#)/i.test(text);
}

const UNSAFE: PictureInfo = { animated: false, height: 0, type: 'svg', unsafe: true, width: 0 };

/** An SVG has no pixel size of its own, so what it says is read (width and height with their units, or its viewBox). One that holds pictures or outside links, or sets its size by style, is not opened (unsafe). */
function svg(text: string, root: Record<string, string>): PictureInfo {
	if (svgHoldsOutsideThings(text) || /(?:^|[;\s])(?:width|height)\s*:/i.test(root.style ?? '')) return UNSAFE;

	const w = lengthPx(root.width);
	const h = lengthPx(root.height);
	const box = (root.viewbox ?? '').trim().split(/[\s,]+/).map(Number);

	if (w === null || h === null) return UNSAFE;

	const view = box.length === 4 && box.every(Number.isFinite);

	return { animated: false, height: h || (view ? Math.abs(box[3]) : 0), type: 'svg', width: w || (view ? Math.abs(box[2]) : 0) };
}

/** What a picture file says it is, from its first bytes; null when it is not a picture this reads (or its size is 0). */
export function readPictureInfo(head: Uint8Array): PictureInfo | null {
	const sized = (info: PictureInfo | null) => (info && info.width > 0 && info.height > 0 ? info : null);

	if (head.length >= 8 && head[0] === 0x89 && ascii(head, 1, 'PNG')) return sized(png(head));

	if (head.length >= 4 && head[0] === 0xff && head[1] === 0xd8) return sized(jpeg(head));

	if (ascii(head, 0, 'GIF8')) return sized(gif(head));

	if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WEBP')) return sized(webp(head));

	// the decoder drops a byte-order mark by itself
	const text = new TextDecoder().decode(head);
	const root = svgRoot(text);

	return root ? svg(text, root) : null;
}

/** The caps, before any decode: file size, then pixels (the count and the longest side). `size` is the whole file's bytes; `head` its first bytes. */
export function checkPicture(head: Uint8Array, size: number): { ok: true; info: PictureInfo } | { ok: false; reason: PictureRefusal } {
	const info = readPictureInfo(head);

	if (!info) return { ok: false, reason: 'unreadable' };

	if (info.unsafe) return { ok: false, reason: 'unsafe-svg' };

	if (size > (info.type === 'svg' ? ASK_PICTURE.MAX_SVG_BYTES : ASK_PICTURE.MAX_SOURCE_BYTES)) return { ok: false, reason: 'too-big' };

	if (info.width > ASK_PICTURE.MAX_SOURCE_SIDE || info.height > ASK_PICTURE.MAX_SOURCE_SIDE || info.width * info.height > ASK_PICTURE.MAX_SOURCE_PIXELS) return { ok: false, reason: 'too-many-pixels' };

	return { info, ok: true };
}
