/**
 * The Memory page's view of a chat's pins (P5): the active pins with everything a row and a pin page say (when, kind, where it came from, whether it was
 * edited), the older pins, and the counts, all as the store counts them (`GET /api/pins?conv=`, the same read the prompt block uses).
 * Changing a pin goes through `pins.service.ts` (remove, undo, edit), which sends the page token.
 */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';

const FROMS = ['you', 'assistant', 'tool', 'run', 'web'] as const;
const STATUSES = ['active', 'older', 'removed', 'superseded'] as const;

export interface PinRecord {
	id: string;
	/** when it was pinned (ms); 0 for a pin moved in from before pins kept a time */
	t: number;
	status: (typeof STATUSES)[number];
	kind: 'hand' | 'auto';
	from: (typeof FROMS)[number];
	tool: string | null;
	text: string;
	/** the exact words it came from, when they differ from `text` */
	quote: string | null;
	edited: boolean;
	/** the message it came from (the link back for Go to message), or null */
	msg: string | null;
	/** moved in from the old pinned-facts field: no time, no link back */
	legacy: boolean;
}

export interface PinsPageCounts {
	active: number;
	max: number;
	older: number;
}

/** The ladder (Keep for this project / Keep for all chats): whether the chat is in a project, and where each pin's words are already kept. */
export interface PinsLadder {
	project: boolean;
	kept: Record<string, ('me' | 'project')[]>;
}

export interface PinsPage {
	pins: PinRecord[];
	older: PinRecord[];
	counts: PinsPageCounts;
	ladder: PinsLadder;
}

const num = (value: unknown, fallback: number): number =>
	typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function parseRecord(raw: unknown): PinRecord | null {
	if (typeof raw !== 'object' || raw === null) return null;

	const { edited, from, id, kind, legacy, quote, ref, status, t, tool } = raw as Record<
		string,
		unknown
	>;
	const msg = typeof ref === 'object' && ref !== null ? (ref as Record<string, unknown>).msg : null;
	const body = (raw as Record<string, unknown>).text;
	const source = FROMS.find((f) => f === from);
	const state = STATUSES.find((s) => s === status);

	if (
		typeof id !== 'string' ||
		typeof body !== 'string' ||
		!source ||
		!state ||
		(kind !== 'hand' && kind !== 'auto')
	)
		return null;

	return {
		edited: edited === true,
		from: source,
		id,
		kind,
		legacy: legacy === true,
		msg: typeof msg === 'string' ? msg : null,
		quote: text(quote),
		status: state,
		t: num(t, 0),
		text: body,
		tool: text(tool)
	};
}

function parseList(raw: unknown): PinRecord[] {
	return Array.isArray(raw) ? raw.map(parseRecord).filter((p): p is PinRecord => p !== null) : [];
}

function parseLadder(raw: unknown): PinsLadder {
	const record: Record<string, unknown> =
		typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
	const kept: PinsLadder['kept'] = {};

	if (typeof record.kept === 'object' && record.kept !== null) {
		for (const [pin, places] of Object.entries(record.kept)) {
			if (!Array.isArray(places)) continue;

			kept[pin] = places.filter((p): p is 'me' | 'project' => p === 'me' || p === 'project');
		}
	}

	return { kept, project: record.project === true };
}

/** The store's answer, checked field by field: a pin that is not well formed is left out, never guessed. */
export function parsePinsPage(body: unknown): PinsPage {
	const record: Record<string, unknown> =
		typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
	const pins = parseList(record.pins);
	const older = parseList(record.older);
	const c: Record<string, unknown> =
		typeof record.counts === 'object' && record.counts !== null
			? (record.counts as Record<string, unknown>)
			: {};

	return {
		counts: {
			active: num(c.active, pins.length),
			max: num(c.max, 30),
			older: num(c.older, older.length)
		},
		ladder: parseLadder(record.ladder),
		older,
		pins
	};
}

export async function readPinsPage(conv: string): Promise<PinsPage> {
	const response = await storeFetch(`${STORE_URL}/api/pins?conv=${encodeURIComponent(conv)}`);

	if (!response.ok) throw await storeFailure(response);

	return parsePinsPage(await response.json());
}
