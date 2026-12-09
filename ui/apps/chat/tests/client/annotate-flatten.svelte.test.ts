import { ANNOTATE_MAX_MP, ANNOTATE_MAX_SIDE } from '#lib/constants/annotate.constants.ts';
import { flattenMarks } from '#lib/utils/annotate/flatten.ts';
import type { Mark } from '#lib/utils/annotate/model.ts';
import { describe, expect, it } from 'vitest';

/** A solid white picture of the given size, as the PNG blob a surface would hand in. */
async function whitePicture(width: number, height: number): Promise<Blob> {
	const canvas = document.createElement('canvas');

	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d');

	if (!ctx) throw new Error('no 2d context');

	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, width, height);

	return new Promise((resolve, reject) =>
		canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/png')
	);
}

async function pixels(
	png: Blob
): Promise<{
	at: (fx: number, fy: number) => [number, number, number, number];
	width: number;
	height: number;
}> {
	const bitmap = await createImageBitmap(png);
	const canvas = document.createElement('canvas');

	canvas.width = bitmap.width;
	canvas.height = bitmap.height;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });

	if (!ctx) throw new Error('no 2d context');

	ctx.drawImage(bitmap, 0, 0);

	return {
		at: (fx, fy) => {
			const d = ctx.getImageData(
				Math.round(fx * (bitmap.width - 1)),
				Math.round(fy * (bitmap.height - 1)),
				1,
				1
			).data;

			return [d[0], d[1], d[2], d[3]];
		},
		height: bitmap.height,
		width: bitmap.width
	};
}

const isWhite = (p: number[]) => p[0] > 245 && p[1] > 245 && p[2] > 245;
const box: Mark = {
	a: { x: 0.25, y: 0.25 },
	b: { x: 0.75, y: 0.75 },
	id: 'b',
	kind: 'box',
	note: '',
	page: 1
};
const hi: Mark = {
	a: { x: 0.1, y: 0.8 },
	b: { x: 0.9, y: 0.95 },
	id: 'h',
	kind: 'highlight',
	note: '',
	page: 1
};
const pin: Mark = { at: { x: 0.5, y: 0.1 }, id: 'n', kind: 'note', note: '', page: 1 };

describe('flatten: marks burned into the picture at known fractions', () => {
	it('draws a box edge where the fractions say, and leaves the inside and the far corner white', async () => {
		const out = await flattenMarks(await whitePicture(800, 600), [box]);
		const p = await pixels(out.png);

		expect(out.width).toBe(800);
		expect(isWhite(p.at(0.25, 0.5))).toBe(false); // the left edge of the box
		expect(isWhite(p.at(0.75, 0.5))).toBe(false); // the right edge
		expect(isWhite(p.at(0.5, 0.25))).toBe(false); // the top edge
		expect(isWhite(p.at(0.5, 0.5))).toBe(true); // inside
		expect(isWhite(p.at(0.02, 0.98))).toBe(true); // far corner
	});

	it('tints a highlight and leaves the rest of the picture alone', async () => {
		const p = await pixels((await flattenMarks(await whitePicture(800, 600), [hi])).png);

		expect(isWhite(p.at(0.5, 0.875))).toBe(false);
		expect(isWhite(p.at(0.5, 0.4))).toBe(true);
	});

	it('burns a numbered badge at a note (sampled beside its white digit), and a different mark shows no badge there', async () => {
		const withBadge = await pixels((await flattenMarks(await whitePicture(800, 600), [pin])).png);

		expect(isWhite(withBadge.at(0.5 - 12 / 799, 0.1))).toBe(false);
		expect(isWhite(withBadge.at(0.5, 0.6))).toBe(true);
	});

	it('marks land at the same fractions on a picture of another size', async () => {
		const small = await pixels((await flattenMarks(await whitePicture(400, 300), [box])).png);

		expect(isWhite(small.at(0.25, 0.5))).toBe(false);
		expect(isWhite(small.at(0.5, 0.5))).toBe(true);
	});

	it('scales a big picture under the cap, marks and all', async () => {
		const out = await flattenMarks(await whitePicture(3000, 2000), [box]);
		const p = await pixels(out.png);

		expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(ANNOTATE_MAX_SIDE);
		expect(out.width * out.height).toBeLessThanOrEqual(ANNOTATE_MAX_MP * 1_000_000);
		expect(p.width).toBe(out.width);
		expect(isWhite(p.at(0.25, 0.5))).toBe(false);
		expect(out.png.type).toBe('image/png');
	});

	it('only marks of the asked page are drawn', async () => {
		const other: Mark = { ...box, id: 'o', page: 2 };
		const p = await pixels(
			(await flattenMarks(await whitePicture(400, 300), [other], { page: 1 })).png
		);

		expect(isWhite(p.at(0.25, 0.5))).toBe(true);
	});
});
