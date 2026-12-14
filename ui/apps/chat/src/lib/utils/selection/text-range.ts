/**
 * The ONE selection helper (docs/plans/pins.md section 4, docs/plans/annotate.md 3.1 / 5.4 / 8.1): it turns what the person selected in the page into
 * "these exact words, in this part of this message", or says why it cannot. Pins use it now; Ask about this reuses it (it does not build a second one).
 *
 * A PART is one piece of text that has its own words: a message's text, one tool call's result. A surface marks a part with
 *
 *   data-pin-part="<part id>"  data-pin-msg="<message id>"  data-pin-from="you|assistant|tool"  [data-pin-tool="<tool name>"]
 *
 * A selection must sit inside ONE part. One that starts in one part and ends in another is refused (the same rule as `source_of` in the store: a quote is
 * checked against one source), so a pin never mixes the person's words with a tool's. Offsets (`start`, `end`) count characters of the part's rendered text.
 */
import type { AskFrom } from '#lib/types/index.ts';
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

/** What the person is told when a selection in a file cannot take a note. */
export const NOTE_REFUSAL_TEXT: Record<Refusal, string> = {
	empty: 'Select some words first.',
	outside: 'Select words inside the file to add a note.',
	'two-parts': 'That selection runs outside the file. Select inside the file text.'
};

const elementOf = (node: Node | null): Element | null =>
	node === null
		? null
		: node.nodeType === Node.ELEMENT_NODE
			? (node as Element)
			: node.parentElement;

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

/** What every part kind shares: the exact words, where they sit in the part's text, where they are on screen. */
interface Clamped {
	element: Element;
	quoted: string;
	start: number;
	end: number;
	rect: PinRange['rect'];
}

/** The selection cut back to ONE part found by `selector` (the shared rule for pins and for notes on a file), or why not. */
function clampToPart(
	selection: Selection | null,
	doc: Document,
	selector: string,
	usable: (element: Element) => boolean
): { ok: true; found: Clamped } | { ok: false; reason: Refusal } {
	if (!selection || selection.rangeCount === 0 || selection.isCollapsed)
		return { ok: false, reason: 'empty' };

	const range = selection.getRangeAt(0);
	const first = elementOf(range.startContainer)?.closest(selector) ?? null;
	const last = elementOf(range.endContainer)?.closest(selector) ?? null;
	const element = first ?? last;

	if (!element || !usable(element)) return { ok: false, reason: 'outside' };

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
		found: {
			element,
			end: start + raw.trim().length,
			quoted,
			rect: { bottom: box.bottom, left: box.left, right: box.right, top: box.top },
			start
		},
		ok: true
	};
}

/** The selection as a pinnable range, or why not. `doc` is the page (the default is the one this runs in). */
export function rangeFromSelection(
	selection: Selection | null,
	doc: Document = document
): RangeResult {
	const result = clampToPart(selection, doc, PIN_PART_SELECTOR, (element) => partInfo(element) !== null);

	if (!result.ok) return result;

	const { element, end, quoted, rect, start } = result.found;
	const info = partInfo(element);

	return info ? { ok: true, range: { ...info, end, quoted, rect, start } } : { ok: false, reason: 'outside' };
}

/**
 * A text, markdown or code file's own text is marked with `data-note-part="<path>"` (the old Add note, removed from the UI by select-and-ask S1; deleted in S7). Pins never read these parts and notes
 * never read a message's parts, so the two actions cannot take each other's words.
 */
export const NOTE_PART_SELECTOR = '[data-note-part]';

export interface NoteRange {
	/** the file's path, from the part */
	file: string;
	quoted: string;
	start: number;
	end: number;
	rect: PinRange['rect'];
}

export type NoteRangeResult = { ok: true; range: NoteRange } | { ok: false; reason: Refusal };

export function noteRangeFromSelection(
	selection: Selection | null,
	doc: Document = document
): NoteRangeResult {
	const result = clampToPart(selection, doc, NOTE_PART_SELECTOR, (el) => Boolean(el.getAttribute('data-note-part')));

	if (!result.ok) return result;

	const { element, ...rest } = result.found;

	return { ok: true, range: { ...rest, file: element.getAttribute('data-note-part') ?? '' } };
}

/**
 * Select and ask (docs/plans/select-and-ask.md 3.3): a surface in the side panel marks its text with
 *
 *   data-ask-part="<id>"  data-ask-from="<AskFrom>"  [data-ask-title]  [data-ask-where]  [data-ask-version]
 *
 * and the SAME `clampToPart` reads the selection inside it: one part, exact words, the offsets that equal the part's own text. Pins read
 * `data-pin-part` and notes read `data-note-part`; none of the three reads another's parts.
 */
export const ASK_PART_SELECTOR = '[data-ask-part]';

const ASK_FROMS: readonly AskFrom[] = ['file', 'pdf', 'docx', 'image', 'web', 'hidden-web', 'log', 'run', 'attachment'];

export interface AskRange {
	/** what kind of surface the part is */
	from: AskFrom;
	/** the part's id: a file's path, a log's name */
	id: string;
	/** a file name or a page title for the card and the block */
	title: string;
	/** a path or an address, '' when the title says it */
	where: string;
	/** a file's `${modified}:${size}` when the part was drawn */
	version?: string;
	/** a PDF's page (from 1), when the part is one page's text layer (`data-ask-page`) */
	page?: number;
	quoted: string;
	start: number;
	end: number;
	/** the part's whole text, so the place (lines, a heading) can be worked out from the offsets */
	text: string;
	/** a Word file's headings (`data-ask-heading` on a paragraph with `data-para`): the paragraph's number and its words, in order */
	headings?: { at: number; text: string }[];
	rect: PinRange['rect'];
}

export type AskRangeResult = { ok: true; range: AskRange } | { ok: false; reason: Refusal };

export function askRangeFromSelection(
	selection: Selection | null,
	doc: Document = document
): AskRangeResult {
	const result = clampToPart(selection, doc, ASK_PART_SELECTOR, (el) => {
		const from = el.getAttribute('data-ask-from');

		return Boolean(el.getAttribute('data-ask-part')) && ASK_FROMS.some((f) => f === from);
	});

	if (!result.ok) return result;

	const { element, ...rest } = result.found;
	const from = ASK_FROMS.find((f) => f === element.getAttribute('data-ask-from'));
	const id = element.getAttribute('data-ask-part') ?? '';

	if (!from) return { ok: false, reason: 'outside' };

	const page = Number(element.getAttribute('data-ask-page'));
	const headings =
		from === 'docx'
			? [...element.querySelectorAll('[data-ask-heading][data-para]')].map((h) => ({ at: Number(h.getAttribute('data-para')), text: h.textContent?.trim() ?? '' }))
			: undefined;

	return {
		ok: true,
		range: {
			...rest,
			...(Number.isInteger(page) && page >= 1 ? { page } : {}),
			...(headings ? { headings } : {}),
			from,
			id,
			text: element.textContent ?? '',
			title: element.getAttribute('data-ask-title') || id,
			version: element.getAttribute('data-ask-version') || undefined,
			where: element.getAttribute('data-ask-where') ?? ''
		}
	};
}
