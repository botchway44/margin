import { boardSummary } from './board-text.ts';
import type { AskItem } from '#lib/types/index.ts';

/** What the Get feedback card tells the model: the board in a few words, and where to read it. */
export const feedbackQuote = (elementsText: string): string =>
	`Board: ${boardSummary(elementsText)}. Read it with board_read, then give feedback on it.`;

/** The card Get feedback puts in the message box (it is sent with the message, like any selected thing). */
export function feedbackItem(elementsText: string, id: string): AskItem {
	return {
		at: {},
		comment: '',
		id,
		kind: 'file',
		quote: feedbackQuote(elementsText),
		source: { from: 'file', label: "this chat's whiteboard", title: 'Board', where: '' }
	};
}
