/**
 * The floating comment popover's state (docs/plans/floating-ask-input.md 2): ONE thing is being commented on at a time, anywhere in the panel. `new` is a
 * selection (words, an area, a drawing) that is not a card yet: Enter adds it with the comment. `edit` is a card that exists (its numbered bubble was
 * pressed): the comment is the card's own, in askStore, the same one the card in the chat edits. Opening one closes the card's detail in the chat (only one
 * editor at a time). The anchors are functions, so the popover follows scroll and zoom; null means the thing is gone.
 */
import { askStore } from '#lib/stores/ask.svelte.ts';
import type { AskItem } from '#lib/types/index.ts';
import type { EdgeRect } from '#lib/utils/ask/line-rects.ts';

interface Common {
	/** where it hangs, in viewport pixels; null when the thing is gone */
	anchor: () => EdgeRect | null;
	/** what had the focus: it gets it back */
	opener: HTMLElement | null;
}

export type FloatTarget =
	| (Common & {
			kind: 'new';
			item: AskItem;
			/** the chat the card belongs to (the whiteboard's own chat, fixed when its tab opened); unset: the chat on screen */
			chat?: string;
			/** the outline of the pending selection (one box per line); the popover draws it while the selection is no longer a live one */
			boxes?: () => EdgeRect[];
			/** told the id once the card is really added (a surface that keeps its own markers) */
			onadded?: (id: string) => void;
			/** Esc: put the selection back, so the pill is there again */
			restore?: () => void;
	  })
	| (Common & { kind: 'edit'; id: string });

class AskFloat {
	target = $state<FloatTarget | null>(null);

	close(): void {
		this.target = null;
	}

	show(target: FloatTarget): void {
		askStore.opened = null;
		this.target = target;
	}
}

export const askFloat = new AskFloat();

const union = (rects: readonly EdgeRect[]): EdgeRect | null =>
	rects.length === 0
		? null
		: {
				bottom: Math.max(...rects.map((r) => r.bottom)),
				left: Math.min(...rects.map((r) => r.left)),
				right: Math.max(...rects.map((r) => r.right)),
				top: Math.min(...rects.map((r) => r.top))
			};

export { union as unionRect };

/** The numbered bubble of a card was pressed: its comment opens in the popover, at the card's mark (or at its bubble). */
export function openAskEditor(id: string): void {
	const css = CSS.escape(id);
	const rectOf = (el: Element): EdgeRect => {
		const r = el.getBoundingClientRect();

		return { bottom: r.bottom, left: r.left, right: r.right, top: r.top };
	};

	askFloat.show({
		anchor: () => {
			const marks = [...document.querySelectorAll(`[data-mark="${css}"]`)];
			const bubble = document.querySelector(`[data-bubble-of="${css}"]`);

			return union(marks.length > 0 ? marks.map(rectOf) : bubble ? [rectOf(bubble)] : []);
		},
		id,
		kind: 'edit',
		opener: document.activeElement instanceof HTMLElement ? document.activeElement : null
	});
}
