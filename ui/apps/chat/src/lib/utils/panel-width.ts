/** Width rules shared by the panels on the right that are dragged by their left edge (the side panel and the Runs rail). */

/** Keep `width` between `min` and `max`, whole pixels. If the window leaves less room than `min`, `min` wins. */
export function clampPanelWidth(width: number, min: number, max: number): number {
	return Math.round(Math.min(Math.max(min, max), Math.max(min, width)));
}

/** How far one arrow key moves a focused handle. */
export const PANEL_KEY_STEP = 24;

/** The width after an arrow key on the handle (left widens, right narrows), or null for any other key. */
export function panelWidthAfterKey(key: string, width: number): number | null {
	if (key === 'ArrowLeft') return width + PANEL_KEY_STEP;

	if (key === 'ArrowRight') return width - PANEL_KEY_STEP;

	return null;
}
