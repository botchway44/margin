/**
 * What a hand pin of selected words is made of (docs/plans/pins.md section 4): the `text` that enters the prompt, the exact `quote`, and the link back.
 *
 * Shortening (checked, never invented): over 500 characters, code keeps WHOLE lines of the selection, verbatim, in their original order, joined with
 * " [...] ": first the lines that hold a code, number, path or URL (the store's ledger patterns), then the first line. A line is never cut and never
 * reworded, so every kept line is a substring of the quote (a test checks it). A line longer than the room is split at sentence ends; if even a sentence does
 * not fit, nothing is pinned and the person is told to select a shorter part.
 */
import { MEMORY_LIMITS } from '#lib/constants/memory-limits.constants.ts';
import { cpLength, sanitizePinText, stripInvisible } from '#lib/utils/pins-block.ts';

/** The most characters a pin's `quote` keeps (the store's PIN_QUOTE_CHARS); a longer selection keeps its link back only. */
export const QUOTE_MAX = 4000;
export const SHORTEN_JOINER = ' [...] ';

// the ledger_digest.py FACT_PATTERNS (store/src/chatstore/ledger_digest.py), as one test per line
const FACT_LINE = [
	/\b[A-Z]{1,6}-\d{2,6}\b/,
	/\b(?:HTTP|status|error|code)\W{0,3}[1-5]\d\d\b/i,
	/\b\d+\s+(?:failed|passed|errors?|warnings?)\b/i,
	/(?:~|\.{0,2})\/[\w.-]+(?:\/[\w.-]+)+/,
	/https?:\/\/[^\s)\]>"']+/,
	/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/,
	/\bv?\d+\.\d+\.\d+(?:[-+][\w.]+)?\b/,
	/\b\d+(?:\.\d+)?\s?(?:ms|s|MB|KB|GB|kB|%)(?!\w)/
];
const hasFact = (line: string): boolean => FACT_LINE.some((p) => p.test(line));

export interface PinText {
	/** what enters the prompt: one line, at most 500 characters */
	text: string;
	/** the exact words, or null when they are too long to keep */
	quote: string | null;
	/** set when `text` is shorter than the selection */
	shortened: { from: number; to: number } | null;
}

export type PinTextResult = ({ ok: true } & PinText) | { ok: false; reason: string };

/** The lines of a selection, trimmed, none empty; a line over `max` is split at sentence ends. */
function units(quote: string, max: number): string[] {
	const out: string[] = [];

	for (const line of quote.split(/\r\n|[\n\r\u0085\u2028\u2029]/)) {
		const text = line.replace(/\s+/g, ' ').trim();

		if (!text) continue;

		if (cpLength(text) <= max) out.push(text);
		else
			out.push(
				...(text.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) ?? [])
					.map((s) => s.trim())
					.filter(Boolean)
			);
	}

	return out;
}

/** The pin's words from a selection: whole when they fit, else the verbatim lines that fit. */
export function pinTextFrom(
	raw: string,
	max: number = MEMORY_LIMITS.PINNED_MAX_FACT_CHARS
): PinTextResult {
	const quote = stripInvisible(raw).replace(/\r\n?/g, '\n').trim();
	const whole = sanitizePinText(quote, Number.MAX_SAFE_INTEGER);

	if (!whole) return { ok: false, reason: 'Select some words first.' };

	const kept = cpLength(quote) <= QUOTE_MAX ? quote : null;

	if (cpLength(whole) <= max) return { ok: true, quote: kept, shortened: null, text: whole };

	const lines = units(quote, max).filter((u) => cpLength(u) <= max);
	const first = lines[0];
	const wanted = new Set<number>();

	let used = 0;

	const take = (index: number): void => {
		if (wanted.has(index)) return;

		const extra = cpLength(lines[index]) + (wanted.size ? cpLength(SHORTEN_JOINER) : 0);

		if (used + extra > max) return;

		wanted.add(index);
		used += extra;
	};

	if (first === undefined) {
		return { ok: false, reason: 'Too long to pin as one piece. Select a shorter part of it.' };
	}

	lines.forEach((line, index) => hasFact(line) && take(index));
	take(0);

	const text = [...wanted]
		.sort((a, b) => a - b)
		.map((i) => lines[i])
		.join(SHORTEN_JOINER);

	return { ok: true, quote: kept, shortened: { from: cpLength(whole), to: cpLength(text) }, text };
}

/** "Pinned, shortened to 480 of 2,300 characters": the line's note for a shortened pin. */
export function shortenedNote(s: { from: number; to: number }): string {
	return `shortened to ${s.to.toLocaleString('en')} of ${s.from.toLocaleString('en')} characters`;
}
