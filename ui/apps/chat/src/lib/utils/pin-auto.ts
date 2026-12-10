/**
 * Automatic pins, the app's side (docs/plans/pins.md section 6, slice P4). After a reply the app sends the latest turn to the store (`POST /api/pins/observe`);
 * the store's code rules decide what, if anything, is pinned (store/src/chatstore/autopins.py). Here: what is sent (the turn, clipped), how the answer is read
 * (field by field: a pin that is not well formed is left out, never guessed), and what the quiet line under the reply says.
 */
import type { BlockPin } from './pins-block';

/** One message's text is cut here before it is sent (a token found beyond it is simply not seen). 60 messages of this size, even in 3-byte characters, stay under the store's 600,000-byte limit. */
export const OBSERVE_CONTENT_MAX = 3000;
/** The most messages of one turn that are sent: the person's message and the NEWEST ones (the reply is at the end; the store reads no more than this either). */
export const OBSERVE_MESSAGES_MAX = 60;

/** What the store reads of a message. */
export interface TurnMessage {
	id: string;
	role: string;
	content: string;
	timestamp: number;
	toolCalls?: string;
	toolCallId?: string;
	synthetic?: true;
}

interface StoredMessage {
	id: string;
	role: string;
	content?: string;
	timestamp?: number;
	toolCalls?: string;
	toolCallId?: string;
	isSynthetic?: boolean;
}

/** The latest turn: the last real user message and everything after it, each message clipped, at most OBSERVE_MESSAGES_MAX. */
export function turnMessages(messages: readonly StoredMessage[]): TurnMessage[] {
	let last = -1;

	messages.forEach((m, i) => {
		if (m.role === 'user' && m.isSynthetic !== true) last = i;
	});

	if (last < 0) return [];

	const turn = messages.slice(last);
	const kept =
		turn.length <= OBSERVE_MESSAGES_MAX
			? turn
			: [turn[0]!, ...turn.slice(-(OBSERVE_MESSAGES_MAX - 1))];

	return kept
		.filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'tool')
		.map((m) => ({
			content: (m.content ?? '').slice(0, OBSERVE_CONTENT_MAX),
			id: m.id,
			role: m.role,
			synthetic: m.isSynthetic === true ? true : undefined,
			timestamp: m.timestamp ?? 0,
			toolCallId: m.toolCallId ?? undefined,
			toolCalls: m.toolCalls ?? undefined
		}));
}

/** One automatic pin as the line shows it. */
export interface AutoItem {
	id: string;
	text: string;
	from: BlockPin['from'];
	label: string | null;
	tool: string | null;
	/** the message it came from (Go to message), if the store linked one */
	msg: string | null;
	/** the texts of the pins this one replaced (kept in history) */
	replaces: string[];
	/** the texts of the person's own pins it differs from (those are never replaced) */
	differs: string[];
}

export interface AutoLine {
	items: AutoItem[];
	/** pins the cap moved to Older pins to make room */
	moved: number;
	/** texts that were not pinned because every place was taken by the person's own pins */
	full: string[];
	/** set when an outside writer (claude, codex) wrote a pin: the person's words left this computer, and the line says so (the writer's name) */
	external?: string;
}

export interface AutoOutcome extends AutoLine {
	/** why nothing was read: off, private, no-reply, seen */
	skipped: string | null;
}

const FROMS: readonly BlockPin['from'][] = ['you', 'assistant', 'tool', 'run', 'web'];
const strings = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

function parseItem(raw: unknown): AutoItem | null {
	if (typeof raw !== 'object' || raw === null) return null;

	const entry = raw as Record<string, unknown>;
	const pin =
		typeof entry.pin === 'object' && entry.pin !== null
			? (entry.pin as Record<string, unknown>)
			: null;

	if (!pin) return null;

	const { from, id, label, text, tool } = pin;
	const source = FROMS.find((f) => f === from);

	if (typeof id !== 'string' || typeof text !== 'string' || !source || pin.kind !== 'auto')
		return null;

	const ref =
		typeof pin.ref === 'object' && pin.ref !== null ? (pin.ref as Record<string, unknown>) : null;

	return {
		differs: strings(entry.differsFrom),
		from: source,
		id,
		label: typeof label === 'string' ? label : null,
		msg: ref && typeof ref.msg === 'string' ? ref.msg : null,
		replaces: strings(entry.replaces),
		text,
		tool: typeof tool === 'string' ? tool : null
	};
}

/** The store's answer to `observe`, checked field by field. */
export function parseObserve(body: unknown): AutoOutcome {
	const record: Record<string, unknown> =
		typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
	const made: unknown[] = Array.isArray(record.made) ? record.made : [];

	return {
		...(typeof record.external === 'string' && record.external
			? { external: record.external }
			: {}),
		full: strings(record.full),
		items: made.map(parseItem).filter((i): i is AutoItem => i !== null),
		moved:
			typeof record.movedToOlder === 'number' && Number.isFinite(record.movedToOlder)
				? record.movedToOlder
				: 0,
		skipped: typeof record.skipped === 'string' ? record.skipped : null
	};
}

export interface AutoWords {
	/** the bold word: "Pinned", "Pinned 2 things", "Pins are full, not pinned" */
	word: string;
	/** the pin's own words (one pin, or the one that did not fit); null when several are only counted */
	text: string | null;
	/** the small print after it */
	note: string | null;
}

const older = (n: number) =>
	n === 1 ? '1 older pin moved to Memory' : `${n} older pins moved to Memory`;

/** What the quiet line says (plan section 6: "Pinned: ... (from a tool result) · Undo"; two or more are counted; section 7 for a full list). */
export function autoWords(line: AutoLine): AutoWords {
	const [only] = line.items;

	if (line.items.length === 0) {
		return {
			note: 'Unpin one to make room.',
			text: line.full[0] ?? null,
			word: 'Pins are full, not pinned'
		};
	}

	if (line.items.length > 1 || !only) {
		return {
			note:
				[
					...(line.external ? [`written by ${line.external}: your words left this computer`] : []),
					...(line.moved > 0 ? [older(line.moved)] : [])
				].join(' · ') || null,
			text: null,
			word: `Pinned ${line.items.length} things`
		};
	}

	const notes = [
		...(line.external ? [`written by ${line.external}: your words left this computer`] : []),
		...only.replaces.map((t) => `replaces: ${t}`),
		...only.differs.map((t) => `differs from your pin: ${t}`),
		...(line.moved > 0 ? [older(line.moved)] : [])
	];

	return {
		note: notes.length ? notes.join(' · ') : null,
		text: only.from === 'tool' ? `${only.text} (from a tool result)` : only.text,
		word: 'Pinned'
	};
}
