import { pickQuote } from './board-pick-text.ts';
import type { AskItem, AskSource } from '#lib/types/index.ts';

/** Where both whiteboard cards (Get feedback and the selected shapes) say they come from. */
export const BOARD_SOURCE: AskSource = {
	from: 'board',
	label: 'the whiteboard in this chat',
	title: 'Board',
	where: ''
};

/** The card for the selected shapes (it is added with the person's comment), or null when none of those ids is a live shape any more. */
export function boardPickItem(
	elementsText: string,
	ids: Iterable<string>,
	id: string
): AskItem | null {
	const picked = pickQuote(elementsText, ids);

	if (!picked) return null;

	return {
		at: {},
		comment: '',
		id,
		kind: 'shapes',
		quote: picked.quote,
		source: BOARD_SOURCE,
		...(picked.cut ? { cut: true } : {})
	};
}
