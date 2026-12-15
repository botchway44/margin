/**
 * What the live browser's bar keeps in view at each panel width (docs/plans/browser-top-bar.md). The bar is two rows from 1024 px up (tabs, then the controls) and one
 * 44 px row below it. In a narrow panel the least-used controls move into the More menu, in this order: Forward first, then the sign-ins key, and (only in the 44 px
 * row, where each button costs more) Reload. The address box keeps at least 104 px.
 */
export interface ChromeLayout {
	/** under 1024 px: one row of 44 px buttons, and the tabs are one button that shows their count */
	compact: boolean;
	forwardInMore: boolean;
	keyInMore: boolean;
	reloadInMore: boolean;
}

/** the panel width under which Forward / the sign-ins key / Reload move into More; the 44 px row needs more room for the same buttons, so its numbers are higher */
export const MORE_BELOW = {
	compact: { forward: 480, key: 430, reload: 360 },
	wide: { forward: 420, key: 360, reload: 0 }
} as const;

/** the bar's height in px, always: tabs row 28 + controls row 36 + the line under it; compact is one 52 px row (44 px buttons and their padding) and the line */
export const CHROME_HEIGHT = { compact: 53, wide: 65 } as const;

/** `width` is the panel's width in px (0 before it is measured: nothing is moved yet). */
export function chromeLayout(width: number, compact: boolean): ChromeLayout {
	const at = compact ? MORE_BELOW.compact : MORE_BELOW.wide;
	const measured = width > 0;

	return { compact, forwardInMore: measured && width < at.forward, keyInMore: measured && width < at.key, reloadInMore: measured && width < at.reload };
}
