/**
 * What the live browser's bar keeps in view at each panel width (docs/plans/browser-top-bar.md). The bar is one row (the pages are tabs in the panel's strip above it): 36 px from 1024 px up and a 44 px row below it. The sign-ins are never in the bar: "Signed-in sites (n)" is a row of the More menu at every width. In a narrow panel Forward moves into More first, then (only in the 44 px
 * row, where each button costs more) Reload. The address box keeps at least 104 px.
 */
export interface ChromeLayout {
	/** under 1024 px: one row of 44 px buttons */
	compact: boolean;
	forwardInMore: boolean;
	reloadInMore: boolean;
}

/** the panel width under which Forward / Reload move into More (Reload only in the 44 px row, which needs more room for the same buttons) */
export const MORE_BELOW = {
	compact: { forward: 420, reload: 360 },
	wide: { forward: 420, reload: 0 }
} as const;

/** the bar's height in px, always: the controls row 36 + the line under it (the pages are tabs of the panel's own strip, above this bar); compact is one 52 px row (44 px buttons and their padding) and the line */
export const CHROME_HEIGHT = { compact: 53, wide: 37 } as const;

/** `width` is the panel's width in px (0 before it is measured: nothing is moved yet). */
export function chromeLayout(width: number, compact: boolean): ChromeLayout {
	const at = compact ? MORE_BELOW.compact : MORE_BELOW.wide;
	const measured = width > 0;

	return { compact, forwardInMore: measured && width < at.forward, reloadInMore: measured && width < at.reload };
}
