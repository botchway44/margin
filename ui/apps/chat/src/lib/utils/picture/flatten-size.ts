import { ANNOTATE_MAX_MP, ANNOTATE_MAX_SIDE } from '#lib/constants/annotate.constants.ts';
import { IMAGE } from '#lib/constants/image.constants.ts';

/** The size an annotated picture is sent at: under 1.3 megapixels and 1568 px on its longest side, same shape. */
export function fitSize(
	width: number,
	height: number
): { width: number; height: number; scaled: boolean } {
	const scale = Math.min(
		1,
		ANNOTATE_MAX_SIDE / Math.max(width, height),
		Math.sqrt((ANNOTATE_MAX_MP * IMAGE.MEGAPIXELS_TO_PIXELS) / (width * height))
	);

	if (scale >= 1) return { height, scaled: false, width };

	// floor so the product never lands above the cap
	return {
		height: Math.max(1, Math.floor(height * scale)),
		scaled: true,
		width: Math.max(1, Math.floor(width * scale))
	};
}
