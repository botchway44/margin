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
	/** more than one frame: the cut is the picture as it is shown at that moment, one still */
	animated: boolean;
}

export type PictureRefusal = 'too-big' | 'too-many-pixels' | 'unreadable';

export const PICTURE_REFUSAL_TEXT: Record<PictureRefusal, string> = {
	'too-big': 'This picture is too big to ask about.',
	'too-many-pixels': 'This picture has too many pixels to ask about.',
	unreadable: 'This is not a picture Margin can read.'
};

const ascii = (b: Uint8Array, at: number, text: string) => text.length + at <= b.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
const be32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const be16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const le16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const le24 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);

function png(b: Uint8Array): PictureInfo | null {
	if (b.length < 24 || !ascii(b, 12, 'IHDR')) return null;

	// chunks up to the first IDAT: an acTL chunk makes it an animated PNG
	let animated = false;

	for (let at = 8; at + 8 <= b.length; ) {
		if (ascii(b, at + 4, 'acTL')) animated = true;

		if (ascii(b, at + 4, 'IDAT')) break;

		at += 12 + be32(b, at);
	}

	return { animated, height: be32(b, 20), type: 'png', width: be32(b, 16) };
}

function jpeg(b: Uint8Array): PictureInfo | null {
	for (let at = 2; at + 4 <= b.length; ) {
		if (b[at] !== 0xff) return null;

		const marker = b[at + 1];

		if (marker === 0xff) {
			at += 1;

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
	if (b.length < 10) return null;

	// two graphic-control blocks (0x21 0xf9 0x04) is two frames
	let blocks = 0;

	for (let i = 10; i + 2 < b.length; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 0x04) blocks++;

	return { animated: blocks > 1, height: le16(b, 8), type: 'gif', width: le16(b, 6) };
}

function webp(b: Uint8Array): PictureInfo | null {
	if (b.length < 25) return null;

	if (b.length >= 30 && ascii(b, 12, 'VP8X')) return { animated: (b[20] & 2) !== 0, height: le24(b, 27) + 1, type: 'webp', width: le24(b, 24) + 1 };

	if (b.length >= 30 && ascii(b, 12, 'VP8 ') && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { animated: false, height: le16(b, 28) & 0x3fff, type: 'webp', width: le16(b, 26) & 0x3fff };

	if (ascii(b, 12, 'VP8L') && b[20] === 0x2f) {
		const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;

		return { animated: false, height: ((bits >>> 14) & 0x3fff) + 1, type: 'webp', width: (bits & 0x3fff) + 1 };
	}

	return null;
}

/** What a picture file says it is, from its first bytes; null when it is not a picture this reads (or its size is 0). */
export function readPictureInfo(head: Uint8Array): PictureInfo | null {
	const sized = (info: PictureInfo | null) => (info && info.width > 0 && info.height > 0 ? info : null);

	if (head.length >= 8 && head[0] === 0x89 && ascii(head, 1, 'PNG')) return sized(png(head));

	if (head.length >= 4 && head[0] === 0xff && head[1] === 0xd8) return sized(jpeg(head));

	if (ascii(head, 0, 'GIF8')) return sized(gif(head));

	if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WEBP')) return sized(webp(head));

	// the decoder drops a byte-order mark by itself
	const start = new TextDecoder().decode(head.slice(0, 600)).trimStart();

	return /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>/]/i.test(start) ? { animated: false, height: 0, type: 'svg', width: 0 } : null;
}

/** The caps, before any decode: file size, then pixels (the count and the longest side). `size` is the whole file's bytes; `head` its first bytes. */
export function checkPicture(head: Uint8Array, size: number): { ok: true; info: PictureInfo } | { ok: false; reason: PictureRefusal } {
	const info = readPictureInfo(head);

	if (!info) return { ok: false, reason: 'unreadable' };

	if (size > (info.type === 'svg' ? ASK_PICTURE.MAX_SVG_BYTES : ASK_PICTURE.MAX_SOURCE_BYTES)) return { ok: false, reason: 'too-big' };

	if (info.width > ASK_PICTURE.MAX_SOURCE_SIDE || info.height > ASK_PICTURE.MAX_SOURCE_SIDE || info.width * info.height > ASK_PICTURE.MAX_SOURCE_PIXELS) return { ok: false, reason: 'too-many-pixels' };

	return { info, ok: true };
}
