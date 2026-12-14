/**
 * Pictures of Margin's own panel (docs/plans/select-and-ask.md 3.9, S6). Pure: which region of the window to picture, and where a box of that picture is
 * on the screen. The picture itself is taken by the desktop app (desktop/capture.js), of the main window only.
 */
import type { AskBox } from '#lib/types/index.ts';

/** A region of the window in whole pixels. */
export interface PanelRegion {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** The smallest region (either way) worth a picture. */
const MIN_SIDE = 8;

/** The box of a part of the page (its bounding rectangle), in whole pixels and cut back to the window; null when it is not on screen or is tiny. */
export function panelRegion(rect: { left: number; top: number; width: number; height: number }, view: { width: number; height: number }): PanelRegion | null {
	if (![rect.left, rect.top, rect.width, rect.height, view.width, view.height].every(Number.isFinite)) return null;

	const left = Math.max(0, Math.round(rect.left));
	const top = Math.max(0, Math.round(rect.top));
	const right = Math.min(view.width, Math.round(rect.left + rect.width));
	const bottom = Math.min(view.height, Math.round(rect.top + rect.height));
	const width = right - left;
	const height = bottom - top;

	return width >= MIN_SIDE && height >= MIN_SIDE ? { height, width, x: left, y: top } : null;
}

/** A box of the picture (fractions) as the rectangle it covers on the screen. */
export function boxOnScreen(box: AskBox, region: PanelRegion): { left: number; top: number; right: number; bottom: number } {
	return {
		bottom: region.y + (box.y + box.h) * region.height,
		left: region.x + box.x * region.width,
		right: region.x + (box.x + box.w) * region.width,
		top: region.y + box.y * region.height
	};
}
