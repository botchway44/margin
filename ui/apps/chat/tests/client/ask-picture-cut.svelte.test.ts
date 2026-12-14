// Select and ask, S2 (real browser): a region is cut from the picture's own pixels, capped, and drawn on with the same geometry as the screen. A picture that is
// too big, claims a huge size in a few bytes, has location data in it, moves, or is an SVG with a script is handled BEFORE or WITHOUT trusting it.
import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
import { cutPicture } from '#lib/utils/picture/cut.ts';
import { loadPicture } from '#lib/utils/picture/load.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.restoreAllMocks());

const pngBytes = (canvas: HTMLCanvasElement) => new Promise<Uint8Array>((resolve, reject) => canvas.toBlob((b) => (b ? b.arrayBuffer().then((a) => resolve(new Uint8Array(a))) : reject(new Error('toBlob'))), 'image/png'));

/** four colour quarters: red top left, green top right, blue bottom left, white bottom right */
async function quarters(width: number, height: number): Promise<{ url: string; bytes: Uint8Array }> {
	const canvas = document.createElement('canvas');

	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d');

	if (!ctx) throw new Error('no 2d context');

	[['#ff0000', 0, 0], ['#00ff00', 1, 0], ['#0000ff', 0, 1], ['#ffffff', 1, 1]].forEach(([c, i, j]) => {
		ctx.fillStyle = String(c);
		ctx.fillRect(Number(i) * (width / 2), Number(j) * (height / 2), width / 2, height / 2);
	});

	return { bytes: await pngBytes(canvas), url: canvas.toDataURL('image/png') };
}

async function shown(url: string): Promise<HTMLImageElement> {
	const loaded = await loadPicture(url);

	if (!loaded.ok) throw new Error(`refused: ${loaded.reason}`);

	const img = new Image();

	img.src = loaded.picture.url;
	await img.decode();

	return img;
}

async function pixelsOf(url: string): Promise<{ width: number; height: number; at: (fx: number, fy: number) => number[] }> {
	const img = new Image();

	img.src = url;
	await img.decode();
	const canvas = document.createElement('canvas');

	canvas.width = img.naturalWidth;
	canvas.height = img.naturalHeight;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });

	if (!ctx) throw new Error('no 2d context');

	ctx.drawImage(img, 0, 0);

	return { at: (fx, fy) => [...ctx.getImageData(Math.round(fx * (img.naturalWidth - 1)), Math.round(fy * (img.naturalHeight - 1)), 1, 1).data], height: img.naturalHeight, width: img.naturalWidth };
}

const near = (p: number[], rgb: [number, number, number]) => rgb.every((v, i) => Math.abs(p[i] - v) < 24);

describe('an area is cut at the picture\'s own resolution', () => {
	it('a quarter of a 1600 x 1200 picture is 800 x 600 pixels, and is the right quarter', async () => {
		const { url } = await quarters(1600, 1200);
		const cut = await cutPicture(await shown(url), { box: { h: 0.5, w: 0.5, x: 0.5, y: 0 } });
		const p = await pixelsOf(cut.picture.url);

		expect([cut.picture.width, cut.picture.height]).toEqual([800, 600]);
		expect([p.width, p.height]).toEqual([800, 600]);
		expect(near(p.at(0.5, 0.5), [0, 255, 0])).toBe(true);
		expect(cut.picture.url.startsWith('data:image/png;base64,')).toBe(true);
	});

	it('what is shown does not matter: the same box on a picture shown tiny still gives native pixels', async () => {
		const { url } = await quarters(1600, 1200);
		const img = await shown(url);

		img.style.width = '40px';
		img.style.height = '30px';
		document.body.append(img);
		const cut = await cutPicture(img, { box: { h: 0.5, w: 0.5, x: 0, y: 0.5 } });

		img.remove();
		expect([cut.picture.width, cut.picture.height]).toEqual([800, 600]);
		expect(near((await pixelsOf(cut.picture.url)).at(0.5, 0.5), [0, 0, 255])).toBe(true);
	});

	it('a big region is scaled under the caps (1,568 px longest side, 1.3 megapixels), same shape', async () => {
		const { url } = await quarters(4000, 3000);
		const cut = await cutPicture(await shown(url), { box: { h: 1, w: 1, x: 0, y: 0 } });

		expect(Math.max(cut.picture.width, cut.picture.height)).toBeLessThanOrEqual(ASK_PICTURE.MAX_SIDE);
		expect(cut.picture.width * cut.picture.height).toBeLessThanOrEqual(ASK_PICTURE.MAX_MP * 1_000_000);
		expect(cut.scaled).toBe(true);
		expect(Math.abs(cut.picture.width / cut.picture.height - 4 / 3)).toBeLessThan(0.01);
	});

	it('a small region is never blown up', async () => {
		const { url } = await quarters(200, 100);
		const cut = await cutPicture(await shown(url), { box: { h: 1, w: 1, x: 0, y: 0 } });

		expect([cut.picture.width, cut.picture.height]).toEqual([200, 100]);
		expect(cut.scaled).toBe(false);
	});
});

describe('a drawing is burned into its cut with the strokes\' own fractions', () => {
	it('accent pixels sit where the stroke is, and the rest of the picture is untouched', async () => {
		const { url } = await quarters(800, 600);
		// a horizontal stroke through the middle of the box x 0.5..1, y 0.5..1 (white there)
		const strokes = [[{ x: 0.55, y: 0.75 }, { x: 0.95, y: 0.75 }]];
		const cut = await cutPicture(await shown(url), { box: { h: 0.5, w: 0.5, x: 0.5, y: 0.5 }, strokes });
		const p = await pixelsOf(cut.picture.url);

		expect(near(p.at(0.5, 0.5), [0x4f, 0x46, 0xe5])).toBe(true);
		expect(near(p.at(0.5, 0.1), [255, 255, 255])).toBe(true);
		expect(near(p.at(0.5, 0.9), [255, 255, 255])).toBe(true);
	});
});

describe('what is in the file is not in the picture sent', () => {
	function crc32(bytes: Uint8Array): number {
		let c = ~0;

		for (const b of bytes) {
			c ^= b;

			for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
		}

		return ~c >>> 0;
	}

	const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

	it('location data in the file (an EXIF block) is gone from the cut, and the cut is a PNG', async () => {
		const { bytes } = await quarters(64, 64);
		const secret = new TextEncoder().encode('GPS-LAT-5.6037N-LON-0.1870W');
		const body = Uint8Array.from([...new TextEncoder().encode('eXIf'), ...secret]);
		const exif = Uint8Array.from([...be32(secret.length), ...body, ...be32(crc32(body))]);
		// the block goes right after the 25 bytes of signature and header
		const withExif = Uint8Array.from([...bytes.slice(0, 33), ...exif, ...bytes.slice(33)]);
		const blob = new Blob([withExif], { type: 'image/png' });
		const reader = new FileReader();
		const dataUrl = await new Promise<string>((resolve) => {
			reader.onload = () => resolve(String(reader.result));
			reader.readAsDataURL(blob);
		});

		expect(new TextDecoder('latin1').decode(withExif)).toContain('GPS-LAT');

		const cut = await cutPicture(await shown(dataUrl), { box: { h: 1, w: 1, x: 0, y: 0 } });
		const out = Uint8Array.from(atob(cut.picture.url.split(',')[1]), (c) => c.charCodeAt(0));

		expect([...out.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
		expect(new TextDecoder('latin1').decode(out)).not.toContain('GPS-LAT');
		expect(new TextDecoder('latin1').decode(out)).not.toContain('eXIf');
	});

	it('a moving picture (a GIF of two frames) is known as moving, and the cut is one still PNG', async () => {
		const head = [...'GIF89a'].map((c) => c.charCodeAt(0));
		const screen = [1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 0xff, 0xff, 0xff];
		const frame = [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0];
		const gif = Uint8Array.from([...head, ...screen, ...frame, ...frame, 0x3b]);
		const url = URL.createObjectURL(new Blob([gif], { type: 'image/gif' }));
		const loaded = await loadPicture(url);

		expect(loaded.ok && loaded.picture.animated).toBe(true);

		const img = await shown(url);
		const cut = await cutPicture(img, { box: { h: 1, w: 1, x: 0, y: 0 } });

		expect(cut.picture.url.startsWith('data:image/png;base64,')).toBe(true);
		URL.revokeObjectURL(url);
	});

	it('an SVG with a script in it is never opened (so the script never runs), and a plain SVG can be cut', async () => {
		const scripted = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><script>window.__svgRan = true;</script><rect width="200" height="100" fill="#ff0000" onload="window.__svgRan = true"/></svg>';

		expect(await loadPicture(`data:image/svg+xml;base64,${btoa(scripted)}`)).toEqual({ ok: false, reason: 'unsafe-svg' });
		expect((window as unknown as { __svgRan?: boolean }).__svgRan).toBeUndefined();

		const plain = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#ff0000"/></svg>';
		const img = await shown(`data:image/svg+xml;base64,${btoa(plain)}`);
		const cut = await cutPicture(img, { box: { h: 1, w: 1, x: 0, y: 0 } });

		expect(near((await pixelsOf(cut.picture.url)).at(0.5, 0.5), [255, 0, 0])).toBe(true);
	});
});

describe('the caps before anything is decoded', () => {
	const bomb = () => {
		const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

		return Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, ...u32(60000), ...u32(60000), 8, 6, 0, 0, 0, 0, 0, 0, 0]);
	};

	it('a few bytes that claim 60,000 x 60,000 pixels are refused, with no object URL made and no picture decoded', async () => {
		const make = vi.spyOn(URL, 'createObjectURL');
		const decoded = vi.spyOn(window, 'createImageBitmap');
		const url = `data:image/png;base64,${btoa(String.fromCharCode(...bomb()))}`;
		const loaded = await loadPicture(url);

		expect(loaded).toEqual({ ok: false, reason: 'too-many-pixels' });
		expect(make).not.toHaveBeenCalled();
		expect(decoded).not.toHaveBeenCalled();
	});

	it('a file the store says is over the byte cap is refused from its header, and its body is never read', async () => {
		const blob = vi.fn();
		const fetcher = vi.fn(async () => ({ blob, headers: new Headers({ 'content-length': String(ASK_PICTURE.MAX_SOURCE_BYTES + 1) }), ok: true }) as unknown as Response);
		const loaded = await loadPicture('http://127.0.0.1:1/x.png', { fetcher });

		expect(loaded).toEqual({ ok: false, reason: 'too-big' });
		expect(blob).not.toHaveBeenCalled();
	});

	it('something that is not a picture is refused', async () => {
		expect(await loadPicture(`data:text/html;base64,${btoa('<html><script>alert(1)</script></html>')}`)).toEqual({ ok: false, reason: 'unreadable' });
	});

	it('a picture that cannot be fetched says so', async () => {
		const fetcher = vi.fn(async () => ({ headers: new Headers(), ok: false, status: 404 }) as unknown as Response);

		expect(await loadPicture('http://127.0.0.1:1/missing.png', { fetcher })).toEqual({ ok: false, reason: 'failed' });
	});
});


describe('review of #664', () => {
	it('a noisy picture that would be over 4 MB as a PNG is scaled down again, and ends under it', async () => {
		const canvas = document.createElement('canvas');

		canvas.width = 1500;
		canvas.height = 860;
		const ctx = canvas.getContext('2d');

		if (!ctx) throw new Error('no 2d context');

		const data = ctx.createImageData(1500, 860);

		for (let at = 0; at < data.data.length; at += 65536) crypto.getRandomValues(data.data.subarray(at, Math.min(at + 65536, data.data.length)));
		ctx.putImageData(data, 0, 0);
		const bytes = await pngBytes(canvas);

		// a positive control: the picture as it is, uncut, really is over the cap
		expect(bytes.length).toBeGreaterThan(ASK_PICTURE.MAX_OUTPUT_BYTES);

		const cut = await cutPicture(await shown(URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))), { box: { h: 1, w: 1, x: 0, y: 0 } });
		const size = (cut.picture.url.length - cut.picture.url.indexOf(',') - 1) * 0.75;

		expect(size).toBeLessThanOrEqual(ASK_PICTURE.MAX_OUTPUT_BYTES);
		expect(cut.picture.width).toBeLessThan(1500);
		expect(cut.scaled).toBe(true);
	});

	it('a picture whose decoded size is over the pixel cap is not cut (an SVG can say any size, a GIF can grow)', async () => {
		const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="30000" height="30000"><rect width="10" height="10"/></svg>';
		const img = new Image();

		img.src = `data:image/svg+xml;base64,${btoa(svg)}`;
		await img.decode();

		await expect(cutPicture(img, { box: { h: 0.001, w: 0.001, x: 0, y: 0 } })).rejects.toThrow(/too many pixels/);
	});

	it('with no Content-Length the body is read with a limit: over the cap it stops reading and says too big', async () => {
		let pulled = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled++;
				controller.enqueue(new Uint8Array(1_000_000));
			}
		});
		const fetcher = vi.fn(async () => new Response(body, { status: 200 }));

		expect(await loadPicture('http://127.0.0.1:1/huge.png', { fetcher })).toEqual({ ok: false, reason: 'too-big' });
		expect(pulled).toBeLessThan(40);
	});
});
