/**
 * Cuts a picture for the model (docs/plans/select-and-ask.md 3.6): the box is taken from the picture's OWN pixels (never from what is shown, never fetched
 * again), scaled down only to the caps, strokes burned in with the same geometry the screen uses, and written as a new PNG. A PNG made by a canvas carries
 * nothing of the source (no EXIF, no location, no colour profile, one frame), which is the point.
 */
import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
import type { AskBox, AskPicture, AskStroke } from '#lib/types/index.ts';
import type { Mark } from '#lib/utils/annotate/model.ts';
import { pixelRect, strokesInBox } from '#lib/utils/picture/crop.ts';
import { draw } from '#lib/utils/picture/flatten.ts';
import { fitSize } from '#lib/utils/picture/flatten-size.ts';
import { primitives, unit } from '#lib/utils/picture/geometry.ts';

export interface CutOptions {
	box: AskBox;
	/** pen strokes in fractions of the whole picture, burned into the cut */
	strokes?: AskStroke[];
}

export interface CutResult {
	picture: AskPicture;
	/** the region was scaled down to fit the caps */
	scaled: boolean;
}

/** The person-facing reason a cut could not be made. */
export class PictureCutError extends Error {}

const READ_FAILED = 'Margin could not read this picture to cut it.';
const SHRINK = 0.75;
const SHRINKS = 4;

function render(img: HTMLImageElement, rect: ReturnType<typeof pixelRect>, width: number, height: number, strokes: AskStroke[]): HTMLCanvasElement {
	const canvas = document.createElement('canvas');

	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d');

	if (!ctx) throw new PictureCutError('This browser could not make a canvas to cut on.');

	ctx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, width, height);
	const u = unit(width, height);

	strokes.forEach((points, i) => {
		const mark: Mark = { id: `s${i}`, kind: 'pen', note: '', page: 1, points };

		// no badge: a number on a stroke would read as a card's number
		for (const p of primitives(mark, null, width, height)) draw(ctx, p, u);
	});

	return canvas;
}

const toPng = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new PictureCutError(READ_FAILED))), 'image/png'));
const toDataUrl = (blob: Blob) =>
	new Promise<string>((resolve, reject) => {
		const reader = new FileReader();

		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(new PictureCutError(READ_FAILED));
		reader.readAsDataURL(blob);
	});

/** The picture of a box (and the strokes on it), as a data:image/png under the caps. `img` is the picture the person is looking at, already decoded. */
export async function cutPicture(img: HTMLImageElement, options: CutOptions): Promise<CutResult> {
	const naturalWidth = img.naturalWidth;
	const naturalHeight = img.naturalHeight;

	if (!naturalWidth || !naturalHeight) throw new PictureCutError(READ_FAILED);

	// an SVG says any size it likes, and a moving picture can grow: what the browser really decoded is held to the same caps as a file
	if (naturalWidth > ASK_PICTURE.MAX_SOURCE_SIDE || naturalHeight > ASK_PICTURE.MAX_SOURCE_SIDE || naturalWidth * naturalHeight > ASK_PICTURE.MAX_SOURCE_PIXELS) {
		throw new PictureCutError('This picture has too many pixels to cut.');
	}

	const rect = pixelRect(options.box, naturalWidth, naturalHeight);
	const fit = fitSize(rect.sw, rect.sh);
	const strokes = options.strokes ? strokesInBox(options.strokes, options.box) : [];

	let { height, width } = fit;

	try {
		// a noisy picture can be far bigger as a PNG than its pixels say: scale down again, a few times, rather than send megabytes
		for (let tries = 0; ; tries++) {
			const blob = await toPng(render(img, rect, width, height, strokes));

			if (blob.size <= ASK_PICTURE.MAX_OUTPUT_BYTES || tries >= SHRINKS) {
				if (blob.size > ASK_PICTURE.MAX_OUTPUT_BYTES) throw new PictureCutError('This picture is too detailed to send. Try a smaller area.');

				return { picture: { height, url: await toDataUrl(blob), width }, scaled: fit.scaled || width !== fit.width };
			}

			width = Math.max(1, Math.floor(width * SHRINK));
			height = Math.max(1, Math.floor(height * SHRINK));
		}
	} catch (error) {
		// a canvas that holds pixels from another origin refuses to be read: say it plainly
		if (error instanceof PictureCutError) throw error;

		throw new PictureCutError(READ_FAILED);
	}
}
