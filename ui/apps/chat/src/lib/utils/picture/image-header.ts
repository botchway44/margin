/**
 * A picture is looked at BEFORE the browser is asked to decode it (docs/plans/select-and-ask.md 3.6, 7). The size a picture says it has is in its first bytes
 * (PNG, JPEG, GIF, WebP) so a small file that claims to be tens of thousands of pixels wide (a decompression bomb) is refused without decoding a pixel. Pure:
 * bytes in, a verdict out, so every cap is tested without a page.
 */
import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
import { readSvg } from '#lib/utils/picture/svg-check.ts';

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
	/** an SVG with too many elements or nested too deep to be checked */
	tooComplex?: boolean;
	/** an SVG as it was checked, written out again: this is what is shown */
	clean?: string;
}

export type PictureRefusal = 'too-big' | 'too-complex' | 'too-many-pixels' | 'unreadable' | 'unsafe-svg';

export const PICTURE_REFUSAL_TEXT: Record<PictureRefusal, string> = {
	'too-big': 'This picture is too big to ask about.',
	'too-complex': 'This SVG is too complicated to check, so it is not opened.',
	'too-many-pixels': 'This picture has too many pixels to ask about.',
	unreadable: 'This is not a picture Margin can read, or its size could not be found.',
	'unsafe-svg': 'This SVG is not plain drawing (it holds pictures, links or scripts, or it is not valid), so it is not opened.'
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

/** What a picture file says it is, from its first bytes; null when it is not a picture this reads (or its size is 0). */
export function readPictureInfo(head: Uint8Array): PictureInfo | null {
	const sized = (info: PictureInfo | null) => (info && info.width > 0 && info.height > 0 ? info : null);

	if (head.length >= 8 && head[0] === 0x89 && ascii(head, 1, 'PNG')) return sized(png(head));

	if (head.length >= 4 && head[0] === 0xff && head[1] === 0xd8) return sized(jpeg(head));

	if (ascii(head, 0, 'GIF8')) return sized(gif(head));

	if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WEBP')) return sized(webp(head));

	// the decoder drops a byte-order mark by itself
	return readSvg(new TextDecoder().decode(head));
}

/** The caps, before any decode: file size, then pixels (the count and the longest side). `size` is the whole file's bytes; `head` its first bytes. */
export function checkPicture(head: Uint8Array, size: number): { ok: true; info: PictureInfo } | { ok: false; reason: PictureRefusal } {
	const info = readPictureInfo(head);

	if (!info) return { ok: false, reason: 'unreadable' };

	if (info.unsafe) return { ok: false, reason: 'unsafe-svg' };

	if (info.tooComplex) return { ok: false, reason: 'too-complex' };

	if (size > (info.type === 'svg' ? ASK_PICTURE.MAX_SVG_BYTES : ASK_PICTURE.MAX_SOURCE_BYTES)) return { ok: false, reason: 'too-big' };

	if (info.width > ASK_PICTURE.MAX_SOURCE_SIDE || info.height > ASK_PICTURE.MAX_SOURCE_SIDE || info.width * info.height > ASK_PICTURE.MAX_SOURCE_PIXELS) return { ok: false, reason: 'too-many-pixels' };

	return { info, ok: true };
}
