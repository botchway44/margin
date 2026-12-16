/**
 * The press of "Ask about N shapes" (or ⇧⌘A) on the open board: the selected shapes become a card offered in the comment popover that a page pick uses. The card is built from the
 * live scene now (a snapshot of what the person sees) and goes to `owner`, the chat this board belongs to, never to the chat the page shows by then.
 */
import { proposeAskItem } from '#lib/services/ask.service.ts';
import { boardPickItem } from '#lib/utils/board/board-pick-item.ts';
import {
	type BoardSelection,
	clipRect,
	type ScreenRect
} from '#lib/utils/board/board-selection.ts';

/** The part of the open board this needs (the drawing's own chunk is not named here: only Board.svelte loads it). */
interface OpenBoard {
	elementsText: () => string;
	/** the board's own box on screen */
	frame: () => ScreenRect;
	rectOf: (ids: readonly string[]) => ScreenRect | null;
	selection: () => BoardSelection;
}

/** Returns whether it acted: false when a text is being typed or nothing is selected (the key is then not ours). */
export function offerShapes(
	board: () => OpenBoard | null,
	owner: string,
	say: (note: string) => void
): boolean {
	const open = board();

	if (!open) return false;

	const { editing, ids } = open.selection();

	if (editing || ids.length === 0) return false;

	const item = boardPickItem(open.elementsText(), ids, crypto.randomUUID());

	if (!item) {
		say('Those shapes are gone. Select them again.');

		return true;
	}

	// the board is asked again at each look (the person may pan or zoom while the field is open); a closed board gives no rectangle, and the popover closes
	const rect = () => board()?.rectOf(ids) ?? null;
	// the dashed outline is clipped to the board's own box: shapes panned partly out of it never paint over the chat beside it
	const outline = () => {
		const open = board();
		const whole = open?.rectOf(ids);
		const clipped = open && whole ? clipRect(whole, open.frame()) : null;

		return clipped ? [clipped] : [];
	};

	proposeAskItem(item, {
		anchor: rect,
		boxes: outline,
		chat: owner,
		onadded: () =>
			say(`Added ${ids.length === 1 ? 'this shape' : `${ids.length} shapes`} to your message.`)
	});

	return true;
}
