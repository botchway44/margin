/**
 * Where the floating ask things go (docs/plans/floating-ask-input.md 1, 2): the white pill at the end of the selected words and the comment popover under them.
 * Pure: the anchor, the thing's size and the frame (the panel) are all in viewport pixels, already scaled by any zoom. It sits below the anchor, flips above
 * when there is no room, is kept inside the frame, and says `hidden` when the anchor has scrolled out of the frame.
 */
import type { EdgeRect } from '#lib/utils/ask/line-rects.ts';

export interface PlaceInput {
	anchor: EdgeRect;
	size: { w: number; h: number };
	frame: EdgeRect;
	/** which side to try first (default below) */
	prefer?: 'above' | 'below';
	/** between the anchor and the thing (default 8) */
	gap?: number;
	/** between the thing and the frame's edge (default 8) */
	edge?: number;
	/** the left edge it wants (default: the anchor's left) */
	x?: number;
}

export interface Placed {
	x: number;
	y: number;
	side: 'above' | 'below';
	hidden: boolean;
}

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, Math.max(low, high)));

export function place({ anchor, edge = 8, frame, gap = 8, prefer = 'below', size, x }: PlaceInput): Placed {
	const hidden = anchor.bottom < frame.top || anchor.top > frame.bottom || anchor.right < frame.left || anchor.left > frame.right;
	const left = clamp(x ?? anchor.left, frame.left + edge, frame.right - edge - size.w);
	const below = anchor.bottom + gap;
	const above = anchor.top - gap - size.h;
	const fitsBelow = below + size.h <= frame.bottom - edge;
	const fitsAbove = above >= frame.top + edge;
	const side = prefer === 'above' ? (fitsAbove || !fitsBelow ? 'above' : 'below') : fitsBelow || !fitsAbove ? 'below' : 'above';
	const y = clamp(side === 'below' ? below : above, frame.top + edge, frame.bottom - edge - size.h);

	return { hidden, side, x: left, y };
}
