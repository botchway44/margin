// Finds the page in a model reply: the first explain-html block, or a bare page that starts with a tag.

import { EXPLAIN_LANGUAGE } from './constants.ts';

export function extractExplainBlock(reply: string): string | null {
	const fenced = new RegExp('```' + EXPLAIN_LANGUAGE + '[^\\n]*\\n([\\s\\S]*?)(?:```|$)').exec(reply);
	const text = (fenced ? fenced[1] : reply).trim();

	if (!text) return null;

	if (!fenced && !text.startsWith('<')) return null;

	return text;
}
