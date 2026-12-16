import { boardSummary } from './board-text.ts';
import type { AskItem } from '#lib/types/index.ts';

/** What the Get feedback card quotes: only the board in a few words. The quote is a stranger's text to the model (it is fenced as data), so no instruction goes in it. */
export const feedbackQuote = (elementsText: string): string =>
	`Board: ${boardSummary(elementsText)}.`;

/** The instruction, as the person's own words (a card's comment sits outside the fence). When board_read is Blocked it says so, so the model does not try. */
export const feedbackComment = (readBlocked: boolean): string =>
	readBlocked
		? 'Give me feedback on my whiteboard. Reading it (board_read) is blocked in Connectors, so you cannot see it: say so, and that I can unblock it, instead of guessing.'
		: 'Give me feedback on my whiteboard. Read it with board_read first.';

/** The card Get feedback puts in the message box (it is sent with the message, like any selected thing). */
export function feedbackItem(elementsText: string, id: string, readBlocked = false): AskItem {
	return {
		at: {},
		comment: feedbackComment(readBlocked),
		id,
		kind: 'file',
		quote: feedbackQuote(elementsText),
		source: { from: 'file', label: "this chat's whiteboard", title: 'Board', where: '' }
	};
}
