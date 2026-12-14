/**
 * Where the comment popover hangs for a picture, a page or an area (docs/plans/floating-ask-input.md 2): under the action that asked (Add to chat), else under
 * the box on the picture. Boxes are fractions of the frame; the result is in viewport pixels at the moment it is read (so it follows scroll and zoom).
 */
import type { AskBox } from '#lib/types/index.ts';
import type { EdgeRect } from '#lib/utils/ask/line-rects.ts';

export function elementRect(el: Element): EdgeRect {
	const r = el.getBoundingClientRect();

	return { bottom: r.bottom, left: r.left, right: r.right, top: r.top };
}

/** A box (fractions of a frame) in viewport pixels. */
export function boxRect(frame: Element, box: AskBox): EdgeRect {
	const r = frame.getBoundingClientRect();

	return { bottom: r.top + (box.y + box.h) * r.height, left: r.left + box.x * r.width, right: r.left + (box.x + box.w) * r.width, top: r.top + box.y * r.height };
}

/** Under the first of these buttons that is on screen (the action the person pressed), else under the box. */
export function askAnchor(frame: () => Element | null | undefined, box: AskBox, actions: readonly string[] = []): () => EdgeRect | null {
	return () => {
		for (const id of actions) {
			const button = document.querySelector(`[data-testid="${id}"]`);

			if (button instanceof HTMLElement && button.offsetParent !== null) return elementRect(button);
		}

		const el = frame();

		return el ? boxRect(el, box) : null;
	};
}
