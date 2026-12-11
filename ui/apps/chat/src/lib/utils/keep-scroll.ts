/**
 * Where each long list was scrolled to, kept in memory by name so Back lands where the person left. Nothing is written
 * to disk or localStorage: it lasts as long as the window.
 */
import { beforeNavigate } from '$app/navigation';
import { onMount } from 'svelte';

const positions = new Map<string, number>();

export function rememberScroll(name: string, top: number): void {
	positions.set(name, top);
}

export const savedScroll = (name: string): number => positions.get(name) ?? 0;

/**
 * For a page whose list grows as it scrolls: Back lands where the person left. Call it once while the page's script runs.
 * The place is taken just before leaving (the next page is shorter and would clamp it), and put back once the rows are
 * drawn. The page scrolls in the app's main area on a desktop (`data-app-scroll`) and in the window on a phone.
 */
export function useKeepScroll(name: string): void {
	const place = () => {
		const area = document.querySelector<HTMLElement>('[data-app-scroll]');

		return area && area.scrollHeight > area.clientHeight ? area.scrollTop : window.scrollY;
	};

	beforeNavigate(() => rememberScroll(name, place()));

	onMount(() => {
		const target = savedScroll(name);

		let frame = 0;
		let stopped = false;

		const restore = () => {
			if (stopped || frame++ > 40) return;

			const area = document.querySelector<HTMLElement>('[data-app-scroll]');

			if (area && area.scrollHeight > area.clientHeight) area.scrollTop = target;
			else window.scrollTo(0, target);

			// the page is put back until it can reach the place (the rows are drawn over a frame or two)
			if (Math.abs(place() - target) > 2) requestAnimationFrame(restore);
		};

		if (target > 0) requestAnimationFrame(restore);

		return () => {
			stopped = true;
		};
	});
}
