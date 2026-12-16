/**
 * The key (⇧⌘A) for the open board: while a board tab is open and ready it sets what the key does (ask about the selected shapes). It is asked by
 * services/ask.service.ts `askAboutSelection` only when no words are selected (selected words always win). One handler at a time (one board is open); a board only lets go of its own.
 */
/** Returns true when it acted: shapes were selected and the comment popover opened. */
type BoardAsk = () => boolean;

let current: BoardAsk | null = null;

/** The open board sets its handler; the returned function lets it go (and does nothing when another board has taken over since). */
export function setBoardAsk(handler: BoardAsk): () => void {
	current = handler;

	return () => {
		if (current === handler) current = null;
	};
}

/** Offers the open board's selected shapes for a comment. False: no board is open, or nothing is selected there. */
export const askAboutBoardShapes = (): boolean => current?.() ?? false;
