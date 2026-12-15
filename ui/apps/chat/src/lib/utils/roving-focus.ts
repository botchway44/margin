/**
 * One tab stop for a row of buttons (the WAI-ARIA toolbar pattern): Left and Right (and Home, End) move between the enabled buttons marked `data-roving`, and only the
 * one last focused has `tabindex="0"`, so Tab walks past the whole row in one press. A button that becomes disabled never holds the stop.
 */
const SELECTOR = '[data-roving]';

function enabled(node: HTMLElement): HTMLElement[] {
	return [...node.querySelectorAll<HTMLElement>(SELECTOR)].filter((el) => !(el instanceof HTMLButtonElement && el.disabled) && !el.hasAttribute('hidden'));
}

export function roving(node: HTMLElement, options: { orientation?: 'horizontal' | 'vertical' } = {}) {
	const vertical = options.orientation === 'vertical';

	/** the button the person last focused: it keeps the stop for as long as it is enabled */
	let focused: HTMLElement | null = null;

	function sync() {
		const items = enabled(node);
		const keep = focused && items.includes(focused) ? focused : (items.find((el) => el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true') ?? items[0] ?? null);

		for (const el of node.querySelectorAll<HTMLElement>(SELECTOR)) el.tabIndex = el === keep ? 0 : -1;
	}

	function focusin(event: FocusEvent) {
		if (event.target instanceof HTMLElement && event.target.matches(SELECTOR)) {
			focused = event.target;
			sync();
		}
	}

	function keydown(event: KeyboardEvent) {
		const items = enabled(node);
		const at = items.findIndex((el) => el === document.activeElement);

		if (at === -1) return;

		const prev = vertical ? 'ArrowUp' : 'ArrowLeft';
		const next = vertical ? 'ArrowDown' : 'ArrowRight';
		const to = event.key === next ? (at + 1) % items.length : event.key === prev ? (at + items.length - 1) % items.length : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : -1;

		if (to === -1) return;

		event.preventDefault();
		items[to].focus();
	}

	const watch = new MutationObserver(sync);

	watch.observe(node, { attributeFilter: ['disabled', 'aria-selected', 'aria-pressed'], attributes: true, childList: true, subtree: true });
	node.addEventListener('focusin', focusin);
	node.addEventListener('keydown', keydown);
	sync();

	return {
		destroy() {
			watch.disconnect();
			node.removeEventListener('focusin', focusin);
			node.removeEventListener('keydown', keydown);
		}
	};
}
