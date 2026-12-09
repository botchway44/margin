/**
 * The ONE selection helper (docs/plans/pins.md section 4, docs/plans/annotate.md 3.1 / 5.4 / 8.1): it turns what the person selected in the page into
 * "these exact words, in this part of this message", or says why it cannot. Pins use it now; Mark up's "Add note" reuses it (it does not build a second one).
 *
 * A PART is one piece of text that has its own words: a message's text, one tool call's result. A surface marks a part with
 *
 *   data-pin-part="<part id>"  data-pin-msg="<message id>"  data-pin-from="you|assistant|tool"  [data-pin-tool="<tool name>"]
 *
 * A selection must sit inside ONE part. One that starts in one part and ends in another is refused (the same rule as `source_of` in the store: a quote is
 * checked against one source), so a pin never mixes the person's words with a tool's. Offsets (`start`, `end`) count characters of the part's rendered text.
 */
import { stripInvisible } from '#lib/utils/pins-block.ts';

export const PIN_PART_SELECTOR = '[data-pin-part]';

export type PartFrom = 'you' | 'assistant' | 'tool';

const FROMS: readonly PartFrom[] = ['you', 'assistant', 'tool'];

/** Where a selection sits: which message, which part of it. */
export interface PartInfo {
	/** the message the words are in (its id) */
	msg: string;
	/** the part inside the message ("body", or a tool call's id) */
	part: string;
	from: PartFrom;
	/** the tool that produced a `tool` part */
	tool: string | null;
}

export interface PinRange extends PartInfo {
	/** the exact selected words, invisible characters removed */
	quoted: string;
	start: number;
	end: number;
	/** where the selection is on screen (the bar sits above it) */
	rect: { bottom: number; left: number; right: number; top: number };
}

export type Refusal = 'empty' | 'outside' | 'two-parts';

export type RangeResult = { ok: true; range: PinRange } | { ok: false; reason: Refusal };

/** What the person is told when a selection cannot be pinned (plain words, one line). */
export const REFUSAL_TEXT: Record<Refusal, string> = {
	empty: 'Select some words first.',
	outside: 'Select words inside one message to pin them.',
	'two-parts': 'That selection runs across two parts. Select inside one message or one tool result.'
};

const elementOf = (node: Node | null): Element | null =>
	node === null
		? null
		: node.nodeType === Node.ELEMENT_NODE
			? (node as Element)
			: node.parentElement;
const partOf = (node: Node | null): Element | null =>
	elementOf(node)?.closest(PIN_PART_SELECTOR) ?? null;

/** The part's identity from its attributes; null when a part is marked badly (then nothing is pinned from it). */
export function partInfo(element: Element): PartInfo | null {
	const msg = element.getAttribute('data-pin-msg');
	const part = element.getAttribute('data-pin-part');
	const from = FROMS.find((f) => f === element.getAttribute('data-pin-from'));

	if (!msg || !part || !from) return null;

	return { from, msg, part, tool: element.getAttribute('data-pin-tool') || null };
}

/** True when nothing but spacing lies between the two boundary points (a triple click ends at the start of the next block: that is still the same part). */
function onlySpacing(doc: Document, from: [Node, number], to: [Node, number]): boolean {
	const gap = doc.createRange();

	gap.setStart(from[0], from[1]);
	gap.setEnd(to[0], to[1]);

	return gap.toString().trim() === '';
}

/** The selection as a pinnable range, or why not. `doc` is the page (the default is the one this runs in). */
export function rangeFromSelection(
	selection: Selection | null,
	doc: Document = document
): RangeResult {
	if (!selection || selection.rangeCount === 0 || selection.isCollapsed)
		return { ok: false, reason: 'empty' };

	const range = selection.getRangeAt(0);
	const first = partOf(range.startContainer);
	const last = partOf(range.endContainer);
	const element = first ?? last;

	if (!element) return { ok: false, reason: 'outside' };

	const info = partInfo(element);

	if (!info) return { ok: false, reason: 'outside' };

	// the part's own edges: a selection that spills over an edge by spacing only is cut back to the part, anything else is two parts
	const inside = doc.createRange();

	inside.selectNodeContents(element);

	const clamped = range.cloneRange();

	if (range.compareBoundaryPoints(Range.START_TO_START, inside) < 0) {
		if (
			!onlySpacing(
				doc,
				[range.startContainer, range.startOffset],
				[inside.startContainer, inside.startOffset]
			)
		) {
			return { ok: false, reason: 'two-parts' };
		}

		clamped.setStart(inside.startContainer, inside.startOffset);
	}

	if (range.compareBoundaryPoints(Range.END_TO_END, inside) > 0) {
		if (
			!onlySpacing(
				doc,
				[inside.endContainer, inside.endOffset],
				[range.endContainer, range.endOffset]
			)
		) {
			return { ok: false, reason: 'two-parts' };
		}

		clamped.setEnd(inside.endContainer, inside.endOffset);
	}

	const raw = clamped.toString();
	const quoted = stripInvisible(raw.trim());

	if (!quoted) return { ok: false, reason: 'empty' };

	const before = doc.createRange();

	before.selectNodeContents(element);
	before.setEnd(clamped.startContainer, clamped.startOffset);

	const start = before.toString().length + (raw.length - raw.trimStart().length);
	const box = clamped.getBoundingClientRect();

	return {
		ok: true,
		range: {
			...info,
			end: start + raw.trim().length,
			quoted,
			rect: { bottom: box.bottom, left: box.left, right: box.right, top: box.top },
			start
		}
	};
}
