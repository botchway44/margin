// Select and ask, S2: a picture is looked at (its first bytes) BEFORE the browser is asked to decode it. A picture that is too big, has too many pixels, claims a huge
// size in a few bytes (a decompression bomb) or is not a picture is refused with a plain line, and nothing is decoded. Every cap here has a case that goes red without it.
import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
import { checkPicture, PICTURE_REFUSAL_TEXT, readPictureInfo } from '#lib/utils/picture/image-header.ts';
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >> 8) & 255];
const le24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const chunk = (type: string, data: number[]) => [...u32(data.length), ...ascii(type), ...data, 0, 0, 0, 0];

function png(w: number, h: number, animated = false): Uint8Array {
	return Uint8Array.from([
		137, 80, 78, 71, 13, 10, 26, 10,
		...chunk('IHDR', [...u32(w), ...u32(h), 8, 6, 0, 0, 0]),
		...(animated ? chunk('acTL', [0, 0, 0, 2, 0, 0, 0, 0]) : []),
		...chunk('IDAT', [1, 2, 3])
	]);
}

function jpeg(w: number, h: number): Uint8Array {
	const app0 = [0xff, 0xe0, 0, 16, ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
	const sof = [0xff, 0xc0, 0, 17, 8, (h >> 8) & 255, h & 255, (w >> 8) & 255, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];

	return Uint8Array.from([0xff, 0xd8, ...app0, ...sof, 0xff, 0xd9]);
}

function gif(w: number, h: number, frames = 1): Uint8Array {
	const gce = [0x21, 0xf9, 4, 0, 10, 0, 0, 0];
	const image = [0x2c, 0, 0, 0, 0, ...le16(w), ...le16(h), 0, 2, 1, 0, 0];

	return Uint8Array.from([...ascii('GIF89a'), ...le16(w), ...le16(h), 0, 0, 0, ...Array.from({ length: frames }, () => [...gce, ...image]).flat(), 0x3b]);
}

function webpX(w: number, h: number, animated = false): Uint8Array {
	return Uint8Array.from([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8X'), 10, 0, 0, 0, animated ? 2 : 0, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);
}

function webpLossy(w: number, h: number): Uint8Array {
	return Uint8Array.from([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8 '), 10, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h)]);
}

function webpLossless(w: number, h: number): Uint8Array {
	const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);

	return Uint8Array.from([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8L'), 5, 0, 0, 0, 0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255]);
}

const svg = (text: string) => new TextEncoder().encode(text);

describe('readPictureInfo: the size a picture says it has, from its first bytes', () => {
	it('reads a PNG, a JPEG (past its APP0 block), a GIF and the three kinds of WebP', () => {
		expect(readPictureInfo(png(640, 480))).toMatchObject({ animated: false, height: 480, type: 'png', width: 640 });
		expect(readPictureInfo(jpeg(4000, 3000))).toMatchObject({ animated: false, height: 3000, type: 'jpeg', width: 4000 });
		expect(readPictureInfo(gif(120, 90))).toMatchObject({ height: 90, type: 'gif', width: 120 });
		expect(readPictureInfo(webpX(800, 600))).toMatchObject({ height: 600, type: 'webp', width: 800 });
		expect(readPictureInfo(webpLossy(321, 123))).toMatchObject({ height: 123, type: 'webp', width: 321 });
		expect(readPictureInfo(webpLossless(1000, 700))).toMatchObject({ height: 700, type: 'webp', width: 1000 });
	});

	it('knows a moving picture (APNG, a GIF with two frames, an animated WebP) and a still one', () => {
		expect(readPictureInfo(png(8, 8, true))?.animated).toBe(true);
		expect(readPictureInfo(png(8, 8))?.animated).toBe(false);
		expect(readPictureInfo(gif(8, 8, 2))?.animated).toBe(true);
		expect(readPictureInfo(gif(8, 8, 1))?.animated).toBe(false);
		expect(readPictureInfo(webpX(8, 8, true))?.animated).toBe(true);
	});

	it('knows an SVG by its start (no pixel size), and refuses text that is not one', () => {
		expect(readPictureInfo(svg('<html><body>not a picture</body></html>'))).toBeNull();
	});

	it('gives null for anything it cannot read: empty, cut short, or not a picture', () => {
		expect(readPictureInfo(new Uint8Array())).toBeNull();
		expect(readPictureInfo(png(10, 10).slice(0, 12))).toBeNull();
		expect(readPictureInfo(jpeg(10, 10).slice(0, 8))).toBeNull();
		expect(readPictureInfo(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]))).toBeNull();
		expect(readPictureInfo(png(0, 10))).toBeNull();
	});
});

describe('checkPicture: the caps before any decode', () => {
	it('lets a normal picture through', () => {
		expect(checkPicture(png(1920, 1080), 400_000)).toMatchObject({ ok: true });
	});

	it('refuses a file over the byte cap', () => {
		expect(checkPicture(png(10, 10), ASK_PICTURE.MAX_SOURCE_BYTES + 1)).toEqual({ ok: false, reason: 'too-big' });
		expect(checkPicture(png(10, 10), ASK_PICTURE.MAX_SOURCE_BYTES)).toMatchObject({ ok: true });
	});

	it('refuses a small file that says it is enormous (a decompression bomb: 20 bytes of header, 4 billion pixels)', () => {
		expect(checkPicture(png(65535, 65535), 5_000)).toEqual({ ok: false, reason: 'too-many-pixels' });
		expect(checkPicture(jpeg(40000, 40000), 5_000)).toEqual({ ok: false, reason: 'too-many-pixels' });
		expect(checkPicture(gif(60000, 60000), 5_000)).toEqual({ ok: false, reason: 'too-many-pixels' });
	});

	it('refuses by pixel count even when no side is long, and by one very long side', () => {
		const side = Math.floor(Math.sqrt(ASK_PICTURE.MAX_SOURCE_PIXELS)) + 1;

		expect(checkPicture(png(side, side), 5_000)).toEqual({ ok: false, reason: 'too-many-pixels' });
		expect(checkPicture(png(ASK_PICTURE.MAX_SOURCE_SIDE + 1, 2), 5_000)).toEqual({ ok: false, reason: 'too-many-pixels' });
		expect(checkPicture(png(ASK_PICTURE.MAX_SOURCE_SIDE, 2), 5_000)).toMatchObject({ ok: true });
	});

	it('a camera picture at the limit passes (8000 x 6000 is 48 megapixels)', () => {
		expect(checkPicture(jpeg(8000, 6000), 12_000_000)).toMatchObject({ ok: true });
	});

	it('refuses what is not a picture, and an SVG over its own smaller byte cap', () => {
		expect(checkPicture(svg('<html></html>'), 13)).toEqual({ ok: false, reason: 'unreadable' });
	});

	it('says every refusal in plain words', () => {
		for (const text of Object.values(PICTURE_REFUSAL_TEXT)) expect(text).toMatch(/^[A-Z].*\.$/);
	});
});


// Review of #664: the size a file DECLARES is not always the size the browser makes. Every format below was checked for that kind of lie.
const le32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];

/** a GIF whose screen says canvasW x canvasH, with optional extensions before the first frame (a comment, an application block) and a global colour table */
function gifLying(canvasW: number, canvasH: number, frameW: number, frameH: number, options: { left?: number; top?: number; table?: boolean; extensions?: boolean } = {}): Uint8Array {
	const table = options.table ?? false;
	const extensions = options.extensions ? [0x21, 0xfe, 3, 65, 66, 67, 0, 0x21, 0xff, 11, ...ascii('NETSCAPE2.0'), 3, 1, 0, 0, 0] : [];

	return Uint8Array.from([
		...ascii('GIF89a'), ...le16(canvasW), ...le16(canvasH), table ? 0x80 : 0, 0, 0, ...(table ? [0, 0, 0, 255, 255, 255] : []),
		...extensions,
		0x21, 0xf9, 4, 0, 10, 0, 0, 0,
		0x2c, ...le16(options.left ?? 0), ...le16(options.top ?? 0), ...le16(frameW), ...le16(frameH), 0, 2, 1, 0, 0, 0x3b
	]);
}

describe('GIF: the browser grows the picture to fit its first frame', () => {
	it('a canvas of 1 x 1 with a first frame 20,001 pixels wide is refused (over the side cap)', () => {
		expect(checkPicture(gifLying(1, 1, 20001, 1), 100)).toEqual({ ok: false, reason: 'too-many-pixels' });
	});

	it('a canvas of 1 x 1 with a 9,000 x 9,000 first frame is refused (81 megapixels)', () => {
		expect(checkPicture(gifLying(1, 1, 9000, 9000), 100)).toEqual({ ok: false, reason: 'too-many-pixels' });
	});

	it('the frame\'s offset counts too (a small frame placed far out)', () => {
		expect(checkPicture(gifLying(10, 10, 10, 10, { left: 30000 }), 100)).toEqual({ ok: false, reason: 'too-many-pixels' });
	});

	it('walks past a colour table and extensions to the first frame, and a normal GIF still reads as its canvas', () => {
		expect(readPictureInfo(gifLying(120, 90, 120, 90, { extensions: true, table: true }))).toMatchObject({ height: 90, type: 'gif', width: 120 });
		expect(readPictureInfo(gifLying(120, 90, 50, 50, { extensions: true, table: true }))).toMatchObject({ height: 90, width: 120 });
	});

	it('a GIF with no frame in what was read is not a picture it can size', () => {
		expect(readPictureInfo(Uint8Array.from([...ascii('GIF89a'), ...le16(5), ...le16(5), 0, 0, 0]))).toBeNull();
	});
});

describe('the same kind of lie in other formats', () => {
	it('APNG: a frame control chunk (fcTL) bigger than the header says counts', () => {
		const fctl = chunk('fcTL', [...u32(0), ...u32(9000), ...u32(9000), ...u32(0), ...u32(0), 0, 1, 0, 10, 0, 0]);
		const bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', [...u32(1), ...u32(1), 8, 6, 0, 0, 0]), ...chunk('acTL', [0, 0, 0, 2, 0, 0, 0, 0]), ...fctl, ...chunk('IDAT', [1])]);

		expect(checkPicture(bytes, 200)).toEqual({ ok: false, reason: 'too-many-pixels' });
	});

	it('WebP: an animation frame (ANMF) bigger than the canvas counts, by size and by position', () => {
		const anmf = (w: number, h: number, x = 0) => [...ascii('ANMF'), 16, 0, 0, 0, ...le24(x), ...le24(0), ...le24(w - 1), ...le24(h - 1), 10, 0, 0, 0, 0, 0, 0, 0];
		const file = (frame: number[]) => Uint8Array.from([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8X'), 10, 0, 0, 0, 2, 0, 0, 0, ...le24(9), ...le24(9), ...frame]);

		expect(checkPicture(file(anmf(70000, 1)), 200)).toEqual({ ok: false, reason: 'too-many-pixels' });
		expect(checkPicture(file(anmf(9000, 9000)), 200)).toEqual({ ok: false, reason: 'too-many-pixels' });
		expect(checkPicture(file(anmf(4, 4, 70000)), 200)).toEqual({ ok: false, reason: 'too-many-pixels' });
		expect(checkPicture(file(anmf(10, 10)), 200)).toMatchObject({ ok: true });
	});

	it('WebP: a still picture whose bitstream is bigger than its canvas counts', () => {
		const still = Uint8Array.from([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8X'), 10, 0, 0, 0, 0, 0, 0, 0, ...le24(0), ...le24(0), ...ascii('VP8L'), 5, 0, 0, 0, 0x2f, ...le32(((16383) & 0x3fff) | ((16383 & 0x3fff) << 14))]);

		expect(checkPicture(still, 200)).toEqual({ ok: false, reason: 'too-many-pixels' });
	});

	it('JPEG: a progressive picture (SOF2) and an embedded thumbnail do not fool it: the size read is the main picture\'s', () => {
		const thumb = [0xff, 0xc0, 0, 17, 8, 0, 4, 0, 4, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
		const app1 = [0xff, 0xe1, 0, thumb.length + 2, ...thumb];
		const sof2 = (w: number, h: number) => [0xff, 0xc2, 0, 17, 8, (h >> 8) & 255, h & 255, (w >> 8) & 255, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];

		expect(readPictureInfo(Uint8Array.from([0xff, 0xd8, ...app1, ...sof2(6000, 4000)]))).toMatchObject({ height: 4000, type: 'jpeg', width: 6000 });
		expect(checkPicture(Uint8Array.from([0xff, 0xd8, ...app1, ...sof2(30000, 30000)]), 500)).toEqual({ ok: false, reason: 'too-many-pixels' });
	});

	it('JPEG: more than a megabyte of blocks before the size marker is still read when the whole head is given', () => {
		const filler = (n: number) => [0xff, 0xe2, (n + 2) >> 8, (n + 2) & 255, ...new Array(n).fill(7)];
		const blocks = Array.from({ length: 20 }, () => filler(65000)).flat();
		const sof = [0xff, 0xc0, 0, 17, 8, 0x03, 0xe8, 0x07, 0xd0, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];

		expect(readPictureInfo(Uint8Array.from([0xff, 0xd8, ...blocks, ...sof]))).toMatchObject({ height: 1000, width: 2000 });
	});
});

describe('JPEG markers with no length (RST0-7 and TEM) are skipped, as libjpeg does', () => {
	const sof = (w: number, h: number) => [0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];

	it('a fake size marker hidden inside a segment that a restart marker before it makes the browser skip is not the size', () => {
		// FFD8, FFD0 (no length), then an APPF segment of 0xFFFF bytes: a reader that thinks FFD0 has a length lands inside it and finds a fake 16 x 16 marker at offset 65523
		const segment = new Array(0xffff - 2).fill(0);
		const fake = sof(16, 16).slice(0, 9);

		segment.splice(65523 - 8, fake.length, ...fake);
		const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xd0, 0xff, 0xef, 0xff, 0xff, ...segment, ...sof(9000, 9000)]);

		expect(bytes[65523]).toBe(0xff);
		expect(checkPicture(bytes, bytes.length)).toEqual({ ok: false, reason: 'too-many-pixels' });
	});

	it('every restart marker and TEM have no length', () => {
		for (const marker of [0x01, 0xd0, 0xd3, 0xd7]) expect(readPictureInfo(Uint8Array.from([0xff, 0xd8, 0xff, marker, 0xff, 0xe2, 0, 6, 1, 2, 3, 4, ...sof(300, 200)]))).toMatchObject({ height: 200, width: 300 });
	});

	it('fill bytes (FF FF FF) before a marker are skipped', () => {
		expect(readPictureInfo(Uint8Array.from([0xff, 0xd8, 0xff, 0xff, 0xff, ...sof(300, 200)]))).toMatchObject({ height: 200, width: 300 });
		expect(readPictureInfo(Uint8Array.from([0xff, 0xd8, 0xff, 0xd1, 0xff, 0xff, 0xff, ...sof(300, 200)]))).toMatchObject({ height: 200, width: 300 });
	});
});
