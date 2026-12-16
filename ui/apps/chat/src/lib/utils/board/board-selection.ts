/** What the board tells the page about its selection (the drawing's chunk fills them; the page and the ask code only read them). */
export interface BoardSelection {
	/** a text is being typed: nothing can be asked about now */
	editing: boolean;
	/** the ids of the selected shapes (a label counts as the shape that holds it), in drawing order */
	ids: string[];
}

/** A box in viewport pixels. */
export interface ScreenRect {
	bottom: number;
	left: number;
	right: number;
	top: number;
}

/** The part of `rect` that lies inside `frame`, or null when none does (shapes panned out of the board paint nothing outside it). */
export function clipRect(rect: ScreenRect, frame: ScreenRect): ScreenRect | null {
	const clipped = {
		bottom: Math.min(rect.bottom, frame.bottom),
		left: Math.max(rect.left, frame.left),
		right: Math.min(rect.right, frame.right),
		top: Math.max(rect.top, frame.top)
	};

	return clipped.right > clipped.left && clipped.bottom > clipped.top ? clipped : null;
}
