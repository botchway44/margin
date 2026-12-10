/**
 * Keeps what the person is reading where it is while rows are added ABOVE it (older messages of a long chat, C-106).
 * A desktop scrolls the app's main area (`data-app-scroll`); a phone scrolls the document.
 *
 * A row's height is only known once it has been drawn (rows far from the screen are drawn late), so adding the height the new rows
 * had at that moment is not enough: they change size a moment later. Instead one row, the one that was first, is the ANCHOR: it is
 * put back at the place on screen where it was, now and after every size change in the page, until the person scrolls on their own.
 */

/** How long after the rows are added the anchor is held (rows settle within a few frames). */
const HOLD_MS = 800;

/** The element that scrolls the page the given element is in. */
export function scrollerOf(from: Element, isMobile: boolean): HTMLElement {
	if (!isMobile) {
		const area = from.closest<HTMLElement>('[data-app-scroll]');

		if (area) return area;
	}

	return document.scrollingElement instanceof HTMLElement
		? document.scrollingElement
		: document.documentElement;
}

/** How far an anchor has moved from where it should be, and the new scroll position that undoes it. */
export function scrollFix(anchorTop: number, wantedTop: number, scrollTop: number): number {
	return scrollTop + (anchorTop - wantedTop);
}

/**
 * Runs `add` (which puts rows above and waits for them to be in the page), then holds `anchor` at the screen place it had before.
 * `anchor` is the first row that was there. Returns a function that stops holding early (also stops by itself on the person's own
 * wheel, touch, key or pointer, and after HOLD_MS).
 */
export async function keepPlaceWhile(
	from: Element,
	isMobile: boolean,
	add: () => Promise<void>
): Promise<void> {
	const scroller = scrollerOf(from, isMobile);
	const anchor = from.nextElementSibling;

	if (!(anchor instanceof HTMLElement)) {
		await add();

		return;
	}

	const wantedTop = anchor.getBoundingClientRect().top;

	await add();

	if (!anchor.isConnected) return;

	const hold = () => {
		const top = anchor.getBoundingClientRect().top;

		if (Math.abs(top - wantedTop) > 0.5)
			scroller.scrollTop = scrollFix(top, wantedTop, scroller.scrollTop);
	};

	hold();

	const content = scroller.firstElementChild ?? document.body;
	const resize = new ResizeObserver(hold);
	const own: (keyof WindowEventMap)[] = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
	const stop = () => {
		resize.disconnect();
		clearTimeout(timer);
		own.forEach((name) => window.removeEventListener(name, stop));
	};
	const timer = setTimeout(stop, HOLD_MS);

	resize.observe(content);
	own.forEach((name) => window.addEventListener(name, stop, { once: true, passive: true }));
}
