/**
 * The link back and the label of a hand pin made from a selection, a whole message or a web page (docs/plans/pins.md sections 3 and 4, addendum "pin from
 * the Browser"). Pure: nothing is sent here, the service sends what this builds. The store checks every field again; these limits are its own
 * (store/src/chatstore/limits.py: PIN_ID_CHARS, PIN_URL_CHARS, PIN_TITLE_CHARS, PIN_TOOL_CHARS).
 */
import { pinTextFrom } from './pin-spec';
import type { PartInfo, PinRange } from './text-range';
import type { HandPinSpec } from '#lib/services/pins.service.ts';
import { cpSlice, sanitizePinText } from '#lib/utils/pins-block.ts';

const ID_MAX = 80;
const URL_MAX = 2000;
const TITLE_MAX = 300;
const TOOL_MAX = 80;

export type BuiltPin =
	| { ok: true; spec: HandPinSpec; shortened: { from: number; to: number } | null }
	| { ok: false; reason: string };

const fits = (value: string) => value.length > 0 && value.length <= ID_MAX;
const toolOf = (tool: string | null) =>
	tool ? cpSlice(sanitizePinText(tool, TOOL_MAX), TOOL_MAX) || null : null;

/** Where the pin sits in its chat. A scheduled run's chat names the run, and a tool part of it is a run step (`from: run`). */
function refOf(
	part: PartInfo,
	run: string | null,
	span: { start: number; end: number } | null
): Record<string, string | number> | null {
	if (!fits(part.msg)) return null;

	const ref: Record<string, string | number> = { msg: part.msg };

	if (part.part !== 'body' && fits(part.part)) ref.part = part.part;

	if (run && fits(run) && part.from === 'tool') {
		ref.run = run;

		if (ref.part) ref.step = ref.part;
	}

	if (span) {
		ref.start = span.start;
		ref.end = span.end;
	}

	return ref;
}

/** A pin of selected words: exactly those words (shortened only to whole lines), their message and offsets. */
export function buildRangePin(range: PinRange, run: string | null): BuiltPin {
	const made = pinTextFrom(range.quoted);

	if (!made.ok) return made;

	const from = run && range.from === 'tool' ? 'run' : range.from;

	return {
		ok: true,
		shortened: made.shortened,
		spec: {
			from,
			quote: made.quote,
			ref: refOf(range, run, { end: range.end, start: range.start }),
			text: made.text,
			tool: range.from === 'tool' ? toolOf(range.tool) : null
		}
	};
}

/** A pin of a whole message: its words (shortened to whole lines when long), its message, no offsets. */
export function buildMessagePin(msg: string, from: 'you' | 'assistant', text: string): BuiltPin {
	const made = pinTextFrom(text);

	if (!made.ok) return made;

	return {
		ok: true,
		shortened: made.shortened,
		spec: {
			from,
			quote: made.quote,
			ref: refOf({ from, msg, part: 'body', tool: null }, null, null),
			text: made.text,
			tool: null
		}
	};
}

/**
 * A pin of words seen on a web page: ONLY the selected words, with the page's address and title and nothing else of the page. It is data from a stranger:
 * `from: web` makes the model read it as "seen on a web page", never as an instruction (pins-block.ts), and nothing makes one automatically.
 */
export function buildWebPin(selected: string, url: string, title: string): BuiltPin {
	if (!/^https?:\/\/\S+$/.test(url) || url.length > URL_MAX) {
		return { ok: false, reason: 'This page has no address that can be kept with a pin.' };
	}

	const made = pinTextFrom(selected);

	if (!made.ok) return made;

	return {
		ok: true,
		shortened: made.shortened,
		spec: {
			from: 'web',
			quote: made.quote,
			ref: {
				title: cpSlice(sanitizePinText(title, TITLE_MAX), TITLE_MAX) || url.slice(0, TITLE_MAX),
				url
			},
			text: made.text,
			tool: null
		}
	};
}
