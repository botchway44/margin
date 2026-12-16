/**
 * The press of "Ask about N shapes" (or ⇧⌘A) on the open board: the selected shapes become a card offered in the comment popover that a page pick uses. The card is built from the
 * live scene now (a snapshot of what the person sees) and goes to `owner`, the chat this board belongs to, never to the chat the page shows by then.
 */
import type { BoardMount } from './board-mount.ts';
import { proposeAskItem } from '#lib/services/ask.service.ts';
import { boardPickItem } from '#lib/utils/board/board-pick-item.ts';

/** Returns whether it acted: false when a text is being typed or nothing is selected (the key is then not ours). */
export function offerShapes(board: () => BoardMount | null, owner: string, say: (note: string) => void): boolean {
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
	const rects = () => {
		const rect = board()?.rectOf(ids);

		return rect ? [rect] : [];
	};

	proposeAskItem(item, {
		anchor: () => rects()[0] ?? null,
		boxes: rects,
		chat: owner,
		onadded: () => say(`Added ${ids.length === 1 ? 'this shape' : `${ids.length} shapes`} to your message.`)
	});

	return true;
}
