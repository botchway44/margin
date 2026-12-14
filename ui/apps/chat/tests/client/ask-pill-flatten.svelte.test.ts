// The Ask pill's shapes burned into the picture (docs/plans/ask-pill.md): each shape is drawn in its own ink, at the place its fractions say, under the same caps as every cut.
// A white 800 x 400 picture, so any pixel in the ink's colour is the shape's.
import { ASK_INK, ASK_PICTURE } from '#lib/constants/ask.constants.ts';
import type { Mark } from '#lib/utils/annotate/model.ts';
import { cutPicture } from '#lib/utils/picture/cut.ts';
import { describe, expect, it } from 'vitest';

const INK = ASK_INK.palette[1];
const base = { colour: INK, note: '', page: 1 } as const;

async function white(width = 800, height = 400): Promise<HTMLImageElement> {
	const canvas = document.createElement('canvas');

	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d');

	if (!ctx) throw new Error('no 2d context');

	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, width, height);

	const img = new Image();

	img.src = canvas.toDataURL('image/png');
	await img.decode();

	return img;
}

async function pixels(url: string) {
	const img = new Image();

	img.src = url;
	await img.decode();
	const canvas = document.createElement('canvas');

	canvas.width = img.naturalWidth;
	canvas.height = img.naturalHeight;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });

	if (!ctx) throw new Error('no 2d context');

	ctx.drawImage(img, 0, 0);
	const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
	const near = (i: number) => Math.abs(data[i] - 0x3b) < 40 && Math.abs(data[i + 1] - 0x6f) < 40 && Math.abs(data[i + 2] - 0xd8) < 40;

	return {
		height: canvas.height,
		/** is there ink within `r` pixels of the fraction? */
		inkNear: (fx: number, fy: number, r = 6) => {
			for (let dy = -r; dy <= r; dy++) {
				for (let dx = -r; dx <= r; dx++) {
					const x = Math.round(fx * (canvas.width - 1)) + dx;
					const y = Math.round(fy * (canvas.height - 1)) + dy;

					if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height && near((y * canvas.width + x) * 4)) return true;
				}
			}

			return false;
		},
		inkCount: () => {
			let n = 0;

			for (let i = 0; i < data.length; i += 4) if (near(i)) n++;

			return n;
		},
		width: canvas.width
	};
}

const WHOLE = { h: 1, w: 1, x: 0, y: 0 };

async function burn(marks: Mark[], box = WHOLE, img?: HTMLImageElement) {
	const made = await cutPicture(img ?? (await white()), { box, marks });

	return pixels(made.picture.url);
}

describe('each shape is burned in with its own ink, where its fractions say', () => {
	it('an ellipse: ink on its outline, none at its centre and none at the corner of its box', async () => {
		const p = await burn([{ ...base, a: { x: 0.2, y: 0.2 }, b: { x: 0.6, y: 0.8 }, id: 'e', kind: 'ellipse' }]);

		expect(p.inkNear(0.6, 0.5)).toBe(true);
		expect(p.inkNear(0.2, 0.5)).toBe(true);
		expect(p.inkNear(0.4, 0.2)).toBe(true);
		expect(p.inkNear(0.4, 0.5)).toBe(false);
		expect(p.inkNear(0.2, 0.2, 8)).toBe(false);
	});

	it('an arrow: ink along its shaft and at its head, none before it starts', async () => {
		const p = await burn([{ ...base, from: { x: 0.1, y: 0.5 }, id: 'a', kind: 'arrow', to: { x: 0.6, y: 0.5 } }]);

		expect(p.inkNear(0.3, 0.5)).toBe(true);
		expect(p.inkNear(0.6, 0.5)).toBe(true);
		// a wing of the head: half way from the tip (head = 6 units = 18 px at 0.5 rad) is off the shaft
		expect(p.inkNear(0.5901, 0.4893, 2)).toBe(true);
		expect(p.inkNear(0.8, 0.5)).toBe(false);
	});

	it('a line has no head; a rectangle is an outline, not a fill', async () => {
		const p = await burn([
			{ ...base, from: { x: 0.1, y: 0.1 }, id: 'l', kind: 'line', to: { x: 0.5, y: 0.1 } },
			{ ...base, a: { x: 0.2, y: 0.3 }, b: { x: 0.7, y: 0.9 }, id: 'r', kind: 'box' }
		]);

		expect(p.inkNear(0.3, 0.1)).toBe(true);
		expect(p.inkNear(0.45, 0.1 - 14 / 400, 3)).toBe(false);
		expect(p.inkNear(0.2, 0.6)).toBe(true);
		expect(p.inkNear(0.7, 0.6)).toBe(true);
		expect(p.inkNear(0.45, 0.6)).toBe(false);
	});

	it('a step is a disc in the ink with its number in white; a label is its words in the ink', async () => {
		const p = await burn([
			{ ...base, at: { x: 0.3, y: 0.5 }, id: 's', kind: 'step', n: 2 },
			{ ...base, at: { x: 0.5, y: 0.2 }, id: 't', kind: 'text', note: 'here' }
		]);

		// the edge of the disc is ink; the digit makes the middle of it white in places, so the count is a disc minus its number
		expect(p.inkNear(0.3 - 14 / 800, 0.5, 4)).toBe(true);
		expect(p.inkNear(0.52, 0.2 + 8 / 400, 14)).toBe(true);
	});

	it('the thick choice puts more ink than the thin one', async () => {
		const line: Mark = { ...base, from: { x: 0.1, y: 0.5 }, id: 'l', kind: 'line', to: { x: 0.9, y: 0.5 } };
		const thin = await burn([{ ...line, thick: 1 }]);
		const thick = await burn([{ ...line, thick: 3 }]);

		expect(thick.inkCount()).toBeGreaterThan(thin.inkCount() * 1.8);
	});

	it('a cut of part of the picture keeps the shapes in the right place, in the cut\'s own fractions', async () => {
		// a rectangle on the right half; the cut is the right half, so the rectangle's left edge is at a quarter of the cut
		const p = await burn([{ ...base, a: { x: 0.6, y: 0.2 }, b: { x: 0.9, y: 0.8 }, id: 'r', kind: 'box' }], { h: 1, w: 0.5, x: 0.5, y: 0 });

		expect(p.inkNear(0.2, 0.5)).toBe(true);
		expect(p.inkNear(0.8, 0.5)).toBe(true);
		expect(p.inkNear(0.5, 0.5)).toBe(false);
	});

	it('a big picture is still cut under the caps with the shapes on it', async () => {
		const img = await white(3000, 2000);
		const made = await cutPicture(img, { box: WHOLE, marks: [{ ...base, a: { x: 0.1, y: 0.1 }, b: { x: 0.9, y: 0.9 }, id: 'e', kind: 'ellipse' }] });

		expect(Math.max(made.picture.width, made.picture.height)).toBeLessThanOrEqual(ASK_PICTURE.MAX_SIDE);
		expect(made.picture.width * made.picture.height).toBeLessThanOrEqual(ASK_PICTURE.MAX_MP * 1_000_000);
		expect(made.scaled).toBe(true);
	});
});
