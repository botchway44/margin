/**
 * Where each long list was scrolled to, kept in memory by name so Back lands where the person left. Nothing is written
 * to disk or localStorage: it lasts as long as the window.
 */
const positions = new Map<string, number>();

export function rememberScroll(name: string, top: number): void {
	positions.set(name, top);
}

export const savedScroll = (name: string): number => positions.get(name) ?? 0;

/**
 * A Svelte action for a page whose list grows as it scrolls. Back lands where the person left: the saved position is put
 * back once the rows are there, and saved again as they scroll. The page scrolls in the app's main area on a desktop
 * (`data-app-scroll`) and in the window on a phone, so both are followed.
 */
export function keepPageScroll(_node: HTMLElement, name: string) {
	const area = document.querySelector<HTMLElement>('[data-app-scroll]');
	const save = () => rememberScroll(name, Math.max(area?.scrollTop ?? 0, window.scrollY));

	area?.addEventListener('scroll', save, { passive: true });
	window.addEventListener('scroll', save, { passive: true });

	const target = savedScroll(name);

	if (target > 0) {
		requestAnimationFrame(() => {
			if (area && area.scrollHeight > area.clientHeight) area.scrollTop = target;
			else window.scrollTo(0, target);
		});
	}

	return {
		destroy() {
			area?.removeEventListener('scroll', save);
			window.removeEventListener('scroll', save);
		}
	};
}
