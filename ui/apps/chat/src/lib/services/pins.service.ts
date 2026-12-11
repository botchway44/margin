/**
 * Pins (docs/plans/pins.md): the chat store is the ONE source of truth (`chats/<chat>/pins.jsonl`, store/src/chatstore/pins.py). This is the app's side:
 *
 *   readPins / addPin / removePin / undoPin / editPin   GET /api/pins?conv=, POST /api/pins/{add,remove,undo} and PATCH /api/pins (edit the words) (the writes carry the page token, `x-margin-ui`)
 *   ensureHeldPins / rebuildHeldPins          the pins BLOCK for a chat's system message, built once and HELD, so every request has the same bytes (the
 *                                             server's prompt cache stays valid). It is rebuilt only at a new chat and at a compaction.
 *   takePinDelta                              what changed since, as a short fenced note for the tail of the next user message (`pinDelta`)
 *
 * The held block (text plus the list it was made from) is also kept for the chat in the settings file (`appStorage`, ~/.margin/prefs.json, key
 * `margin.pins.held.v1.<chat>`; never in the browser's localStorage, AGENTS.md "No localStorage"), so a reload gives the model the same bytes and the
 * delta stays "what changed since the block". A block an older version kept in the browser is moved once (copied to the file, then deleted there).
 * The conversation's old `pinnedFacts` field is never written here: the store moves it in once, on first read.
 */
import { appStorage } from './app-storage';
import { STORE_URL } from './remote-db';
import { describeError, storeFailure, storeFetch } from './store-error';
import { MEMORY_LIMITS } from '#lib/constants/memory-limits.constants.ts';
import { type AutoOutcome, parseObserve, type TurnMessage } from '#lib/utils/pin-auto.ts';
import { type BlockPin, diffPins, pinDeltaNote, pinsBlock } from '#lib/utils/pins-block.ts';
import { createUiToken, UI_TOKEN_HEADER } from '#lib/utils/ui-token.ts';
import { toast } from 'svelte-sonner';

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
			charsMax: num(c.charsMax, MEMORY_LIMITS.PINNED_MAX_TOTAL_CHARS),
			max: num(c.max, MEMORY_LIMITS.PINNED_MAX_FACTS),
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

/** One write to the store: the answer's record (outcome, pin, pins) and the list after it. An edit is the one change that is not a POST: `PATCH /api/pins {conv, id, text}`. */
async function send(
	action: 'add' | 'auto' | 'copy' | 'edit' | 'keep' | 'observe' | 'remove' | 'undo',
	body: object,
	retried = false
): Promise<{ record: Record<string, unknown>; view: PinsView }> {
	const response = await storeFetch(
		`${STORE_URL}/api/pins${action === 'edit' ? '' : `/${action}`}`,
		{
			body: JSON.stringify(body),
			headers: { 'content-type': 'application/json', [UI_TOKEN_HEADER]: await uiToken.get() },
			method: action === 'edit' ? 'PATCH' : 'POST'
		}
	);

	if (response.status === 403 && !retried) {
		uiToken.reset(); // the store was restarted: it has a new page token

		return send(action, body, true);
	}

	if (!response.ok) throw await storeFailure(response);

	const answer: unknown = await response.json();
	const record: Record<string, unknown> =
		typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : {};
	const view = parseView(record.pins);
	const target = body as { conv?: string; to?: string };
	const key = target.conv ?? target.to;

	if (key && record.pins !== undefined) latest.set(key, view.pins);

	return { record, view };
}

const write = async (
	action: 'add' | 'remove' | 'undo' | 'copy' | 'edit',
	body: object
): Promise<PinsView> => (await send(action, body)).view;

/** What the person's own pin is made of: the words, the exact quote, where they came from and the link back (docs/plans/pins.md section 3). */
export interface HandPinSpec {
	text: string;
	quote: string | null;
	from: BlockPin['from'];
	tool: string | null;
	ref: Record<string, string | number> | null;
}

export interface AddedPin {
	/** added; duplicate = the same words were already pinned (nothing changed) */
	outcome: 'added' | 'duplicate';
	pin: StorePin | null;
	view: PinsView;
}

/**
 * Pin selected words or a whole message by hand: the store takes hand pins only (it sets kind and origin itself), checks every field and the caps,
 * and says in plain words when it will not (a full list, a pin that is too long).
 */
export async function addHandPin(conv: string, spec: HandPinSpec): Promise<AddedPin> {
	const { record, view } = await send('add', {
		conv,
		pin: {
			from: spec.from,
			quote: spec.quote ?? undefined,
			ref: spec.ref ?? undefined,
			text: spec.text,
			tool: spec.tool ?? undefined
		}
	});

	return {
		outcome: record.outcome === 'duplicate' ? 'duplicate' : 'added',
		pin: parsePin(record.pin),
		view
	};
}

/** Pin by hand (`/pin`): always a hand pin; the store decides the caps and says why in plain words. */
export function addPin(conv: string, text: string): Promise<PinsView> {
	return write('add', { conv, pin: { text } });
}

export function removePin(conv: string, id: string): Promise<PinsView> {
	return write('remove', { conv, id });
}

/** A fork starts with the active pins of the chat it was made from (the store copies them as hand pins, same limits). */
export async function copyPins(from: string, to: string): Promise<PinsView> {
	return write('copy', { from, to });
}

/** Change the words of one pin (its own page). The store marks it edited, keeps its place, and says in plain words when the words are not allowed. */
export function editPin(conv: string, id: string, text: string): Promise<PinsView> {
	return write('edit', { conv, id, text });
}

export function undoPin(conv: string, id: string): Promise<PinsView> {
	return write('undo', { conv, id });
}

/**
 * After a reply: the store's code rules read the latest turn and pin what is worth keeping (docs/plans/pins.md section 6; store autopins.py). The answer says
 * what was pinned; it never throws for "nothing" (skipped says why: the chat's switch is off, a private chat, the same reply twice).
 */
export async function observeReply(conv: string, messages: TurnMessage[]): Promise<AutoOutcome> {
	const { record } = await send('observe', { conv, messages });

	return parseObserve(record);
}

/** Is "pin as we go" on for this chat (on unless the person turned it off)? */
export async function readAutoOn(conv: string): Promise<boolean> {
	const response = await storeFetch(query(conv));

	if (!response.ok) throw await storeFailure(response);

	const body: unknown = await response.json();
	const auto =
		typeof body === 'object' && body !== null ? (body as Record<string, unknown>).auto : null;

	return !(
		typeof auto === 'object' &&
		auto !== null &&
		(auto as Record<string, unknown>).on === false
	);
}

/** Turn "pin as we go" on or off for one chat; returns the new state. */
export async function setAutoOn(conv: string, on: boolean): Promise<boolean> {
	const { record } = await send('auto', { conv, on });

	return record.on === true;
}

// ---- the held block and the delta

interface Held {
	block: string;
	/** The list the block stands for. It changes only when the block is rebuilt. */
	snapshot: BlockPin[];
	/** When the block was built (ms): a compaction node older than this has been folded into it. */
	at: number;
}

/** What a user message that carries a pin note says about the list: the pins as they were when it was sent (JSON of the slim list). */
export interface PinNote {
	pinDelta: string;
	pinSeen: string;
}

/** The parts of a stored message these functions read. */
export interface NoteMessage {
	pinDelta?: string;
	pinSeen?: string;
	type?: string;
	content?: string | readonly object[];
	timestamp?: number;
	convId?: string;
}

const held = new Map<string, Held>();
const loads = new Map<string, Promise<void>>();
const warned = new Set<string>();
const keyOf = (conv: string) => `${HELD_PREFIX}${conv}`;
const slim = (p: BlockPin): BlockPin => ({
	from: p.from,
	id: p.id,
	kind: p.kind,
	text: p.text,
	tool: p.tool
});

/** Says once per failure streak that the pins could not be read, so a prompt without them is never a silent surprise. */
function warnOnce(conv: string, error: unknown): void {
	console.warn('Pins not read:', error);

	if (warned.has(conv)) return;

	warned.add(conv);
	toast.warning(
		`Your pins could not be read, so this message goes without them. ${describeError(error)}`
	);
}

const HELD_PREFIX = 'margin.pins.held.v1.';

/**
 * What one prefs entry takes in the settings file, counted the way the store counts it (store/src/chatstore/prefs.py `_write`: the length of
 * json.dumps(data, indent=1, sort_keys=True), with ensure_ascii): the entry's line is ` "key": "value",` plus a newline, the value is JSON-escaped
 * (inner quotes become \", and every non-ASCII UTF-16 unit becomes \uXXXX, 6 characters, so an emoji is 12). The browser's `text.length` is NOT this:
 * a CJK block is about 6 times longer in the file.
 */
export function heldStoreSize(key: string, value: string): number {
	const escaped = JSON.stringify(key) + JSON.stringify(value);

	let size = 5; // the indent, ": ", the comma and the newline

	for (let i = 0; i < escaped.length; i++) size += escaped.charCodeAt(i) > 127 ? 6 : 1;

	return size;
}

/**
 * The most the held blocks of all chats may take in the settings file, measured with heldStoreSize (so in the store's own characters). A full block
 * is about 13-16 KB; the file as a whole is capped at 4 MB (prefs.py MAX_TOTAL) and a save over it is refused for EVERY setting, so pins must never be
 * able to fill it. 1 MiB is a quarter of that even if every block is the worst case, which leaves at least 3 MiB for all other settings. Over the cap the
 * OLDEST blocks (by `at`, when each was built) are deleted first; the block just written is never the one removed (a block moved from the browser has an
 * old `at`). A chat whose block was removed rebuilds it from the store next time (one prompt-cache miss, the same pins).
 */
export const HELD_BLOCKS_MAX_CHARS = 1024 * 1024;

function evictOldHeld(keep: string): void {
	const blocks = appStorage
		.keys(HELD_PREFIX)
		.map((key) => {
			const text = appStorage.getItem(key) ?? '';

			return { at: parseHeld(text)?.at ?? 0, key, size: heldStoreSize(key, text) };
		})
		.sort((a, b) => a.at - b.at);

	let total = blocks.reduce((n, b) => n + b.size, 0);

	for (const b of blocks) {
		if (total <= HELD_BLOCKS_MAX_CHARS) break;

		if (b.key === keep) continue;

		appStorage.removeItem(b.key);
		total -= b.size;
	}
}

/** Keeps the block for the chat. If the settings file cannot be written the block is rebuilt on the next load, which costs one cache miss. */
function remember(conv: string, h: Held): void {
	appStorage.setItem(keyOf(conv), JSON.stringify(h));
	evictOldHeld(keyOf(conv));
}

function parseSlim(list: unknown): BlockPin[] | null {
	if (!Array.isArray(list)) return null;

	return list
		.map(parsePin)
		.filter((p): p is StorePin => p !== null)
		.map(slim);
}

function parseHeld(text: string | null): Held | null {
	try {
		const raw: unknown = text ? JSON.parse(text) : null;

		if (typeof raw !== 'object' || raw === null) return null;

		const { at, block, snapshot } = raw as Record<string, unknown>;
		const list = parseSlim(snapshot);

		if (typeof block !== 'string' || !list) return null;

		return { at: typeof at === 'number' ? at : 0, block, snapshot: list };
	} catch {
		return null;
	}
}

/**
 * The block kept for the chat: the settings file's, else (once) the one an older version kept in the browser, which is copied to the file and then
 * deleted from the browser once the file has confirmed the write. A browser copy that cannot be read is deleted too. Nothing else here touches the browser's storage.
 */
function recall(conv: string): Held | null {
	const key = keyOf(conv);
	const kept = parseHeld(appStorage.getItem(key));
	const old = appStorage.browserCopy(key);

	if (old === null) return kept;

	const moved = kept ?? parseHeld(old);

	if (kept || !moved) {
		appStorage.retireBrowserCopy(key); // the file already has it, or the copy is unreadable
	} else {
		// the browser copy goes ONLY once the file confirms the write; if it fails the copy stays and the next load tries again
		void appStorage.setItemConfirmed(key, old).then((saved) => {
			if (saved) appStorage.retireBrowserCopy(key);
		});
		evictOldHeld(key);
	}

	return moved;
}

async function build(conv: string): Promise<void> {
	const { pins } = await readPins(conv);
	const h: Held = { at: Date.now(), block: pinsBlock(pins), snapshot: pins.map(slim) };

	held.set(conv, h);
	warned.delete(conv);
	remember(conv, h);
}

/**
 * Resolves once this chat's block is held: the one kept for the chat if there is one (the same bytes as before), else built from the store.
 * A failed read holds nothing, says so once, and is retried next time.
 */
export function ensureHeldPins(conv: string): Promise<void> {
	if (held.has(conv)) return Promise.resolve();

	let load = loads.get(conv);

	if (!load) {
		const kept = recall(conv);

		load = (kept ? Promise.resolve().then(() => void held.set(conv, kept)) : build(conv))
			.catch((error: unknown) => warnOnce(conv, error))
			.finally(() => loads.delete(conv));
		loads.set(conv, load);
	}

	return load;
}

/**
 * A new block from the store's list now: called when a compaction finishes (the notes are folded into it). If the store cannot be read the old block and
 * the notes stay as they were (and are not dropped, see foldPinNotes), and it says so once.
 */
export async function rebuildHeldPins(conv: string): Promise<boolean> {
	try {
		await build(conv);

		return true;
	} catch (error) {
		warnOnce(conv, error);

		return false;
	}
}

/** A deleted chat's held block is not needed any more. */
export function forgetHeldPins(conv: string): void {
	held.delete(conv);
	latest.delete(conv);
	warned.delete(conv);

	appStorage.removeItem(keyOf(conv));
	appStorage.retireBrowserCopy(keyOf(conv));
}

/** The block for the chat's system message ('' when there are no pins, or they are not loaded yet). The same text on every call until the next rebuild. */
export function heldPinsBlock(conv: string | undefined | null): string {
	return (conv ? held.get(conv)?.block : undefined) ?? '';
}

const isBoundary = (m: NoteMessage) =>
	m.type === 'compaction' && typeof m.content === 'string' && m.content.trim().length > 0;

/** True when the held block was built after this compaction node: the node's pin notes are in it. */
function folded(conv: string, node: NoteMessage): boolean {
	return (held.get(conv)?.at ?? 0) >= (node.timestamp ?? Infinity);
}

/**
 * The request's messages with the pin notes of the steps a compaction kept as written removed, ONCE the block was rebuilt after that compaction (so they
 * are told once, not twice). Until then (the rebuild is still running, or it failed) the notes stay: the old block plus the notes is the whole truth.
 */
export function foldPinNotes<T extends NoteMessage>(messages: readonly T[]): T[] {
	const node = messages.findLast(isBoundary);

	if (!node?.convId || !folded(node.convId, node)) return [...messages];

	// the request lists a compaction's kept steps AFTER its node, so "before the compaction" is told by time, not by place
	return messages.map((m) =>
		m.pinDelta && (m.timestamp ?? Infinity) < (node.timestamp ?? 0)
			? { ...m, pinDelta: undefined, pinSeen: undefined }
			: m
	);
}

/** The list the model has been told about at the end of `path`: the last pin note's list after the last folded compaction, else the block's list. */
function baselineFor(conv: string, h: Held, path: readonly NoteMessage[]): BlockPin[] {
	const at = path.findLastIndex(isBoundary);
	const usable = at >= 0 && folded(conv, path[at]) ? path.slice(at + 1) : path;

	for (let i = usable.length - 1; i >= 0; i--) {
		const seen = usable[i].pinSeen;

		if (!usable[i].pinDelta || !seen) continue;

		try {
			const list = parseSlim(JSON.parse(seen));

			if (list) return list;
		} catch {
			/* an unreadable record: look further back */
		}
	}

	return h.snapshot;
}

/**
 * What changed since what the model has been told on THIS branch (the block's list plus the notes on the active path), as the note and the list for the
 * next user message, or null when nothing changed or the store could not be read (then nothing is told and nothing is lost: the next message asks again).
 * The baseline is read from the path, never kept in one global place, so editing a message or sending from an earlier point cannot lose a note.
 */
export async function takePinDelta(
	conv: string,
	path: readonly NoteMessage[] = []
): Promise<PinNote | null> {
	await ensureHeldPins(conv);

	const h = held.get(conv);

	if (!h) return null;

	let now: StorePin[];

	try {
		now = (await readPins(conv)).pins;
		warned.delete(conv);
	} catch (error) {
		warnOnce(conv, error);

		return null;
	}

	const before = baselineFor(conv, h, path);
	const { added, removed } = diffPins(before, now);
	const note = pinDeltaNote(added, removed, now.length);

	return note ? { pinDelta: note, pinSeen: JSON.stringify(now.map(slim)) } : null;
}

/** Where a pin's words can be kept past this chat: the project's notes, or the notes for every chat. */
export type KeepPlace = 'me' | 'project';

/**
 * Keep for this project / Keep for all chats (docs/plans/workspaces.md, slice 7): copies the pin's words into the notes once. The pin stays; nothing moves up without this call.
 * `already` = the words were in those notes before. The store says in plain words when it will not (the chat is not in a project, the notes are too long).
 */
export async function keepPin(
	conv: string,
	id: string,
	to: KeepPlace
): Promise<'already' | 'kept'> {
	const { record } = await send('keep', { conv, id, to });

	return record.outcome === 'already' ? 'already' : 'kept';
}
