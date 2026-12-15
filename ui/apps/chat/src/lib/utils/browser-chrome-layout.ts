/**
 * What the live browser's bar keeps in view at each panel width (docs/plans/browser-top-bar.md). The bar is two rows from 1024 px up (tabs, then the controls) and one
 * 44 px row below it. In a narrow panel the least-used controls move into the More menu, in this order: Forward first, then the sign-ins key. The address box keeps the rest.
 */
export interface ChromeLayout {
	/** under 1024 px: one row of 44 px buttons, and the tabs are one button that shows their count */
	compact: boolean;
	forwardInMore: boolean;
	keyInMore: boolean;
}

/** a panel narrower than this puts Forward in More */
export const FORWARD_MORE_BELOW = 420;
/** a panel narrower than this puts the sign-ins key in More too */
export const KEY_MORE_BELOW = 360;

/** the bar's height in px, always: tabs row 28 + controls row 36 + the line under it; compact is one 44 px row with its padding and the line */
export const CHROME_HEIGHT = { compact: 53, wide: 65 } as const;

/** `width` is the panel's width in px (0 before it is measured: nothing is moved yet). */
export function chromeLayout(width: number, compact: boolean): ChromeLayout {
	const measured = width > 0;

	return { compact, forwardInMore: measured && width < FORWARD_MORE_BELOW, keyInMore: measured && width < KEY_MORE_BELOW };
}
