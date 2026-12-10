/**
 * Keeps what the person is reading where it is while rows are added ABOVE it (older messages of a long chat, C-106): the height the
 * new rows add is added to the scroll position. A desktop scrolls the app's main area (`data-app-scroll`); a phone scrolls the document.
 */

/** The element that scrolls the page the given element is in. */
export function scrollerOf(from: Element, isMobile: boolean): HTMLElement {
	if (!isMobile) {
		const area = from.closest<HTMLElement>('[data-app-scroll]');

		if (area) return area;
	}

	return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : document.documentElement;
}

/**
 * Runs `add` (which puts rows above and waits for them to be drawn), then moves the scroll position by the height they added.
 * Returns the pixels it moved by. Nothing moves when the person was at the very top and nothing was added.
 */
export async function keepPlaceWhile(from: Element, isMobile: boolean, add: () => Promise<void>): Promise<number> {
	const scroller = scrollerOf(from, isMobile);
	const heightBefore = scroller.scrollHeight;
	const topBefore = scroller.scrollTop;

	await add();

	const grew = scroller.scrollHeight - heightBefore;

	if (grew !== 0) scroller.scrollTop = topBefore + grew;

	return grew;
}
