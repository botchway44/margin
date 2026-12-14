/** An image (a file in Margin, an attachment, a picture the model made) as a Mark up surface (docs/plans/annotate.md 5.3). */
import { type Surface } from '#lib/stores/annotate.svelte.ts';

/** Pixels need CORS-clean data, so the picture is fetched as a blob (never a tainted canvas). A data address is decoded in place. */
export async function blobFromUrl(url: string): Promise<Blob> {
	if (url.startsWith('data:')) {
		const comma = url.indexOf(',');
		const head = url.slice(5, comma);
		const mime = head.split(';')[0] || 'image/png';
		const bytes = head.includes(';base64')
			? Uint8Array.from(atob(url.slice(comma + 1)), (c) => c.charCodeAt(0))
			: new TextEncoder().encode(decodeURIComponent(url.slice(comma + 1)));

		return new Blob([bytes], { type: mime });
	}

	const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });

	if (!response.ok) throw new Error(`The picture could not be read (${response.status}).`);

	return response.blob();
}

export interface ImageSurfaceInput {
	/** the file name, shown and sent as the title */
	name: string;
	url: string;
	/** where it is from, in plain words: "an image in this chat", "a file in Margin" */
	kindLabel: string;
	/** a path or '' */
	source?: string;
}

export function imageSurface(input: ImageSurfaceInput): Surface {
	return {
		key: `image:${input.name}:${input.url.length}:${input.url.slice(-48)}`,
		kind: 'image',
		kindLabel: input.kindLabel,
		load: async () => {
			const picture = await blobFromUrl(input.url);
			const bitmap = await createImageBitmap(picture);
			const size = { height: bitmap.height, picture, width: bitmap.width };

			bitmap.close();

			return size;
		},
		source: input.source ?? '',
		title: input.name
	};
}
