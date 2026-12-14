/** Burn the marks into the picture (docs/plans/annotate.md 3.5): a PNG at the capped size, drawn with the same geometry as the screen. */
import { ANNOTATE_COLOUR, ANNOTATE_OUTLINE } from '#lib/constants/annotate.constants.ts';
import { fitSize } from '#lib/utils/picture/flatten-size.ts';
import { type Primitive, primitives, unit } from '#lib/utils/picture/geometry.ts';
import { type Mark, numbered } from '#lib/utils/annotate/model.ts';

export interface Flattened {
	png: Blob;
	width: number;
	height: number;
	/** the picture was scaled down to fit the cap */
	scaled: boolean;
}

export function draw(ctx: CanvasRenderingContext2D, p: Primitive, u: number): void {
	const ink = p.colour ?? ANNOTATE_COLOUR;

	ctx.lineJoin = 'round';
	ctx.lineCap = 'round';

	switch (p.t) {
		case 'rect':
			if (p.fill) {
				ctx.globalAlpha = 0.3;
				ctx.fillStyle = ink;
				ctx.fillRect(p.x, p.y, p.w, p.h);
				ctx.globalAlpha = 1;
			}

			if (p.width > 0) {
				ctx.strokeStyle = ANNOTATE_OUTLINE;
				ctx.lineWidth = p.width + u;
				ctx.strokeRect(p.x, p.y, p.w, p.h);
				ctx.strokeStyle = ink;
				ctx.lineWidth = p.width;
				ctx.strokeRect(p.x, p.y, p.w, p.h);
			}

			break;
		case 'ellipse':
			for (const [colour, width] of [
				[ANNOTATE_OUTLINE, p.width + u],
				[ink, p.width]
			] as const) {
				ctx.strokeStyle = colour;
				ctx.lineWidth = width;
				ctx.beginPath();
				ctx.ellipse(p.cx, p.cy, Math.max(0.5, p.rx), Math.max(0.5, p.ry), 0, 0, Math.PI * 2);
				ctx.stroke();
			}

			break;
		case 'poly':
			for (const [colour, width] of [
				[ANNOTATE_OUTLINE, p.width + u],
				[ink, p.width]
			] as const) {
				ctx.strokeStyle = colour;
				ctx.lineWidth = width;
				ctx.beginPath();
				p.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
				ctx.stroke();
			}

			break;
		case 'badge':
			ctx.beginPath();
			ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
			ctx.fillStyle = ink;
			ctx.fill();
			ctx.lineWidth = Math.max(1, u / 2);
			ctx.strokeStyle = ANNOTATE_OUTLINE;
			ctx.stroke();
			ctx.fillStyle = '#ffffff';
			ctx.font = `700 ${Math.round(p.r * 1.2)}px sans-serif`;
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.fillText(String(p.n), p.x, p.y + p.r * 0.05);

			break;
		case 'label':
			ctx.font = `600 ${p.size}px sans-serif`;
			ctx.textAlign = 'left';
			ctx.textBaseline = 'top';
			ctx.lineWidth = Math.max(2, p.size / 5);
			ctx.strokeStyle = '#ffffff';
			ctx.strokeText(p.text, p.x, p.y);
			ctx.fillStyle = ink;
			ctx.fillText(p.text, p.x, p.y);

			break;
	}
}

export async function flattenMarks(
	picture: Blob,
	marks: Mark[],
	options: { page?: number } = {}
): Promise<Flattened> {
	const page = options.page ?? 1;
	const bitmap = await createImageBitmap(picture);

	try {
		const size = fitSize(bitmap.width, bitmap.height);
		const canvas = document.createElement('canvas');

		canvas.width = size.width;
		canvas.height = size.height;
		const ctx = canvas.getContext('2d');

		if (!ctx) throw new Error('This browser could not make a canvas to draw on.');

		ctx.drawImage(bitmap, 0, 0, size.width, size.height);
		const u = unit(size.width, size.height);

		// numbers count over ALL marks, so a page's badge matches the notes list
		for (const { mark, n } of numbered(marks)) {
			if (mark.page !== page) continue;

			for (const p of primitives(mark, n, size.width, size.height)) draw(ctx, p, u);
		}

		const png = await new Promise<Blob>((resolve, reject) =>
			canvas.toBlob(
				(b) => (b ? resolve(b) : reject(new Error('Could not make the picture.'))),
				'image/png'
			)
		);

		return { height: size.height, png, scaled: size.scaled, width: size.width };
	} finally {
		bitmap.close();
	}
}
