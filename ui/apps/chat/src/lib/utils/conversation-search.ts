/**
 * The snippet the search dialog shows under a chat found by what was said in it. The store's word search
 * (SQLite FTS5, `GET /api/search/messages?group=chat&hl=1`) cuts the excerpt and marks every matched word between
 * two control characters; this turns that text into parts the dialog can render, with no markup in between.
 */

/** Start and end of a matched word in the store's snippet (they cannot be typed, so text with brackets is never mistaken for a mark). */
export const SNIPPET_MARK_START = '\u0002';
export const SNIPPET_MARK_END = '\u0003';

export interface ConversationSearchSnippetPart {
	/** A matched word, shown stronger */
	hit: boolean;
	text: string;
}

export type ConversationSearchSnippet = ConversationSearchSnippetPart[];

/** The parts of a marked snippet, on one line. A mark that is never closed ends with the text. */
export function parseMarkedSnippet(raw: string): ConversationSearchSnippet {
	const parts: ConversationSearchSnippet = [];

	let hit = false;

	for (const piece of raw.replace(/\s+/g, ' ').split(/([\u0002\u0003])/)) {
		if (piece === SNIPPET_MARK_START) hit = true;
		else if (piece === SNIPPET_MARK_END) hit = false;
		else if (piece !== '') parts.push({ hit, text: piece });
	}

	return parts;
}
