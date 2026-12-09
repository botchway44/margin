/**
 * Pins (docs/plans/pins.md): the chat store is the ONE source of truth (`chats/<chat>/pins.jsonl`, store/src/chatstore/pins.py). This is the app's side:
 *
 *   readPins / addPin / removePin / undoPin   GET /api/pins?conv= and POST /api/pins/{add,remove,undo} (the writes carry the page token, `x-margin-ui`)
 *   ensureHeldPins / rebuildHeldPins          the pins BLOCK for a chat's system message, built once and HELD, so every request has the same bytes (the
 *                                             server's prompt cache stays valid). It is rebuilt only at a new chat and at a compaction.
 *   takePinDelta                              what changed since, as a short fenced note for the tail of the next user message (`pinDelta`)
 *
 * The held block (text plus the list it was made from) is also kept in this browser for the chat, so a reload gives the model the same bytes and the
 * delta stays "what changed since the block". The conversation's old `pinnedFacts` field is never written here: the store moves it in once, on first read.
 */
import { STORE_URL } from './remote-db';
import { storeFailure, storeFetch } from './store-error';
import { type BlockPin, diffPins, pinDeltaNote, pinsBlock } from '#lib/utils/pins-block.ts';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';

const uiToken = createUiToken(STORE_URL);
const FROMS: readonly BlockPin['from'][] = ['you', 'assistant', 'tool', 'run', 'web'];

/** A pin as the store shows it (the parts the app uses). */
export interface StorePin extends BlockPin {
	label: string | null;
}

export interface PinCounts {
	active: number;
	max: number;
	chars: number;
	charsMax: number;
	older: number;
}

export interface PinsView {
	pins: StorePin[];
	counts: PinCounts;
}

const num = (value: unknown, fallback: number): number =>
	typeof value === 'number' && Number.isFinite(value) ? value : fallback;

function parsePin(raw: unknown): StorePin | null {
	if (typeof raw !== 'object' || raw === null) return null;

	const { from, id, kind, label, text, tool } = raw as Record<string, unknown>;
	const source = FROMS.find((f) => f === from);

	if (
		typeof id !== 'string' ||
		typeof text !== 'string' ||
		!source ||
		(kind !== 'hand' && kind !== 'auto')
	)
		return null;

	return {
		from: source,
		id,
		kind,
		label: typeof label === 'string' ? label : null,
		text,
		tool: typeof tool === 'string' ? tool : null
	};
}

/** The store's answer, checked field by field: a pin that is not well formed is left out, never guessed. */
export function parseView(body: unknown): PinsView {
	const record: Record<string, unknown> =
		typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
	const list: unknown[] = Array.isArray(record.pins) ? record.pins : [];
	const pins = list.map(parsePin).filter((p): p is StorePin => p !== null);
	const c: Record<string, unknown> =
		typeof record.counts === 'object' && record.counts !== null
			? (record.counts as Record<string, unknown>)
			: {};

	return {
		counts: {
			active: num(c.active, pins.length),
			chars: num(c.chars, 0),
			charsMax: num(c.charsMax, 6000),
			max: num(c.max, 30),
			older: num(c.older, 0)
		},
		pins
	};
}

// ---- the store

const latest = new Map<string, StorePin[]>();
const query = (conv: string) => `${STORE_URL}/api/pins?conv=${encodeURIComponent(conv)}`;

/** This chat's active pins, read from the store (the first read moves the old `pinnedFacts` in, once). */
export async function readPins(conv: string): Promise<PinsView> {
	const response = await storeFetch(query(conv));

	if (!response.ok) throw await storeFailure(response);

	const view = parseView(await response.json());

	latest.set(conv, view.pins);

	return view;
}

async function write(
	action: 'add' | 'remove' | 'undo',
	body: object,
	retried = false
): Promise<PinsView> {
	const response = await storeFetch(`${STORE_URL}/api/pins/${action}`, {
		body: JSON.stringify(body),
		headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get() },
		method: 'POST'
	});

	if (response.status === 403 && !retried) {
		uiToken.reset(); // the store was restarted: it has a new page token

		return write(action, body, true);
	}

	if (!response.ok) throw await storeFailure(response);

	const answer: unknown = await response.json();
	const record: Record<string, unknown> =
		typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : {};
	const view = parseView(record.pins);

	latest.set(
		typeof (body as { conv?: unknown }).conv === 'string' ? (body as { conv: string }).conv : '',
		view.pins
	);

	return view;
}

/** Pin by hand (`/pin`): always a hand pin; the store decides the caps and says why in plain words. */
export function addPin(conv: string, text: string): Promise<PinsView> {
	return write('add', { conv, pin: { text } });
}

export function removePin(conv: string, id: string): Promise<PinsView> {
	return write('remove', { conv, id });
}

export function undoPin(conv: string, id: string): Promise<PinsView> {
	return write('undo', { conv, id });
}

// ---- the held block and the delta

interface Held {
	block: string;
	/** The list the block (plus every delta taken so far) stands for: the next delta is the difference from this. */
	snapshot: BlockPin[];
}

const held = new Map<string, Held>();
const loads = new Map<string, Promise<void>>();
const keyOf = (conv: string) => `margin.pins.held.v1.${conv}`;
const slim = (p: BlockPin): BlockPin => ({
	from: p.from,
	id: p.id,
	kind: p.kind,
	text: p.text,
	tool: p.tool
});

function remember(conv: string, h: Held): void {
	try {
		localStorage.setItem(keyOf(conv), JSON.stringify(h));
	} catch {
		/* no storage (private mode, full): the block is rebuilt on the next load, which costs one cache miss */
	}
}

function recall(conv: string): Held | null {
	try {
		const text = localStorage.getItem(keyOf(conv));
		const raw: unknown = text ? JSON.parse(text) : null;

		if (typeof raw !== 'object' || raw === null) return null;

		const { block, snapshot } = raw as Record<string, unknown>;

		if (typeof block !== 'string' || !Array.isArray(snapshot)) return null;

		return {
			block,
			snapshot: snapshot
				.map(parsePin)
				.filter((p): p is StorePin => p !== null)
				.map(slim)
		};
	} catch {
		return null;
	}
}

async function build(conv: string): Promise<void> {
	const { pins } = await readPins(conv);
	const h: Held = { block: pinsBlock(pins), snapshot: pins.map(slim) };

	held.set(conv, h);
	remember(conv, h);
}

/** Resolves once this chat's block is held: read back from this browser if it was made before, else built from the store. A failed read is retried next time. */
export function ensureHeldPins(conv: string): Promise<void> {
	if (held.has(conv)) return Promise.resolve();

	let load = loads.get(conv);

	if (!load) {
		const kept = recall(conv);

		load = (kept ? Promise.resolve().then(() => void held.set(conv, kept)) : build(conv))
			.catch((error: unknown) => {
				console.warn('Pins not loaded:', error);
			})
			.finally(() => loads.delete(conv));
		loads.set(conv, load);
	}

	return load;
}

/** A deleted chat's held block is not needed any more. */
export function forgetHeldPins(conv: string): void {
	held.delete(conv);
	latest.delete(conv);

	try {
		localStorage.removeItem(keyOf(conv));
	} catch {
		/* no storage */
	}
}

/** A new block from the store's list now: called at a new chat's start and when a compaction finishes (the delta is folded in). */
export async function rebuildHeldPins(conv: string): Promise<void> {
	try {
		await build(conv);
	} catch (error) {
		console.warn('Pins not rebuilt:', error);
	}
}

/** The block for the chat's system message ('' when there are no pins, or they are not loaded yet). The same text on every call until the next rebuild. */
export function heldPinsBlock(conv: string | undefined | null): string {
	return (conv ? held.get(conv)?.block : undefined) ?? '';
}

/**
 * What changed since the held block (and the deltas already taken), as the note for the next user message, or ''. Taking it moves the baseline on, so a
 * pin change is told to the model once. The store is asked first, so a pin made elsewhere (another tab, an automatic rule) is included.
 */
export async function takePinDelta(conv: string): Promise<string> {
	await ensureHeldPins(conv);

	const h = held.get(conv);

	if (!h) return '';

	let now = latest.get(conv) ?? [];

	try {
		now = (await readPins(conv)).pins;
	} catch {
		/* the store did not answer: what was last seen is used */
	}

	const { added, removed } = diffPins(h.snapshot, now);
	const note = pinDeltaNote(added, removed, now.length);

	if (!note) return '';

	h.snapshot = now.map(slim);
	remember(conv, h);

	return note;
}
