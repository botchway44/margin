/**
 * Turns a canvas into a data:image/png held to the output cap (ASK_PICTURE.MAX_OUTPUT_BYTES). A noisy picture can be far bigger as a PNG than its pixels
 * say, so the canvas is made again a few times at a smaller size rather than sending megabytes. Shared by pictures (cut.ts) and PDF pages (ask/pdf-render.ts).
 */
import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
import type { AskPicture } from '#lib/types/index.ts';

/** The person-facing reason a picture could not be made. */
export class PictureCutError extends Error {}

export const READ_FAILED = 'Margin could not read this picture to cut it.';
const SHRINK = 0.75;
const SHRINKS = 4;

const toPng = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new PictureCutError(READ_FAILED))), 'image/png'));
const toDataUrl = (blob: Blob) =>
	new Promise<string>((resolve, reject) => {
		const reader = new FileReader();

		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(new PictureCutError(READ_FAILED));
		reader.readAsDataURL(blob);
	});

/**
 * `render(width, height)` returns a canvas of exactly that size (the first call is at the given size, later ones smaller). Resolves with the picture and
 * whether it had to be made smaller than asked. Refuses, in plain words, when even the smallest try is over the cap.
 */
export async function pngUnderCap(render: (width: number, height: number) => HTMLCanvasElement, width: number, height: number): Promise<{ picture: AskPicture; shrunk: boolean }> {
	let w = width;
	let h = height;

	try {
		for (let tries = 0; ; tries++) {
			const blob = await toPng(render(w, h));

			if (blob.size <= ASK_PICTURE.MAX_OUTPUT_BYTES || tries >= SHRINKS) {
				if (blob.size > ASK_PICTURE.MAX_OUTPUT_BYTES) throw new PictureCutError('This picture is too detailed to send. Try a smaller area.');

				return { picture: { height: h, url: await toDataUrl(blob), width: w }, shrunk: w !== width };
			}

			w = Math.max(1, Math.floor(w * SHRINK));
			h = Math.max(1, Math.floor(h * SHRINK));
		}
	} catch (error) {
		// a canvas that holds pixels from another origin refuses to be read: say it plainly
		if (error instanceof PictureCutError) throw error;

		throw new PictureCutError(READ_FAILED);
	}
}
