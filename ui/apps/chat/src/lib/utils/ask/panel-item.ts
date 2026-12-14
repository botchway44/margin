/**
 * An area or a drawing on a text surface (docs/plans/select-and-ask.md 3.9, S6): the card carries the picture of the panel AND the words under the box. The
 * words are a quote like any other (fenced as data when sent) and the place is lines or paragraphs; no character offsets are kept, so the text view does
 * not tint them as if the person had selected them.
 */
import type { AskItem } from '#lib/types/index.ts';
import { itemFromRange } from '#lib/utils/ask/place.ts';
import type { AskRange } from '#lib/utils/selection/text-range.ts';

/** The card with the words under its box added (when there are any). Everything else about it stays as it was. */
export function withWordsUnder(item: AskItem, range: AskRange | null): AskItem {
	if (!range) return item;

	const words = itemFromRange(range, item.id);

	if (!words.quote) return item;

	const { end: _end, start: _start, ...place } = words.at;

	return { ...item, at: { ...item.at, ...place }, quote: words.quote, ...(words.cut ? { cut: true } : {}) };
}
