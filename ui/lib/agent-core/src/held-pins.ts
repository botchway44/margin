/**
 * The held pins block (docs/plans/pins.md): built once from the store's pins and kept, so every request carries the same bytes (the model server's
 * prompt cache depends on them), rebuilt only at a new chat and after a compaction, and the changes since told on the next user message.
 * ONE implementation for the app and margin-cli. Where the block is kept (the app's settings file through `appStorage`, margin-cli's through the
 * store's prefs route) and where the pins come from are two small ports each client fills.
 */
import { asNumber, asString, isRecord, tryParseJson, type JsonValue } from './json.js';
import { blockCoversNode, isCompactionBoundary, type NoteMessage } from './request/fold-pins.js';
import { diffPins, pinDeltaNote, pinsBlock, type BlockPin } from './pins-block.js';

export const HELD_PREFIX = 'margin.pins.held.v1.';

/**
 * The most the held blocks of all chats may take in the settings file, counted the way the store counts it (heldStoreSize). A full block is about 13-16 KB;
 * the file as a whole is capped at 4 MB (store/src/chatstore/prefs.py MAX_TOTAL) and a save over it is refused for EVERY setting, so pins must never be
 * able to fill it. 1 MiB is a quarter of that even if every block is the worst case. Over the cap the OLDEST blocks (by `at`, when each was built) go
 * first; the block just written never does (a block moved from the browser has an old `at`). A chat whose block was removed rebuilds it from the store
 * next time (one prompt-cache miss, the same pins).
 */
export const HELD_BLOCKS_MAX_CHARS = 1024 * 1024;

/**
 * What one prefs entry takes in the settings file, counted the way the store counts it (store/src/chatstore/prefs.py `_write`: the length of
 * json.dumps(data, indent=1, sort_keys=True), with ensure_ascii): the entry's line is ` "key": "value",` plus a newline, the value is JSON-escaped
 * (inner quotes become \", and every non-ASCII UTF-16 unit becomes \uXXXX, 6 characters, so an emoji is 12). A string's own `length` is NOT this:
 * a CJK block is about 6 times longer in the file.
 */
export function heldStoreSize(key: string, value: string): number {
	const escaped = JSON.stringify(key) + JSON.stringify(value);

	let size = 5; // the indent, ": ", the comma and the newline

	for (let i = 0; i < escaped.length; i++) size += escaped.charCodeAt(i) > 127 ? 6 : 1;

	return size;
}

export interface Held {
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

/** Where a pin came from, if the value says one of the five places. */
function pinFrom(value: JsonValue | undefined) {
	switch (value) {
		case 'you':
		case 'assistant':
		case 'tool':
		case 'run':
		case 'web':
			return value;
		default:
			return undefined;
	}
}

/** The parts of a pin the block and the note use, in the order the block stores them. */
export function slimPin(p: BlockPin): BlockPin {
	return { from: p.from, id: p.id, kind: p.kind, text: p.text, tool: p.tool };
}

/** The pins in a list from the store or from a kept block: the ones that read as pins, slimmed. null: not a list. */
export function parseSlimPins(list: JsonValue | undefined): BlockPin[] | null {
	if (!Array.isArray(list)) return null;

	return list.flatMap((item): BlockPin[] => {
		if (!isRecord(item)) return [];

		const source = pinFrom(item.from);
		const { id, kind, text, tool } = item;

		if (typeof id !== 'string' || typeof text !== 'string' || !source || (kind !== 'hand' && kind !== 'auto')) return [];

		return [{ from: source, id, kind, text, tool: typeof tool === 'string' ? tool : null }];
	});
}

/** A block read back from where it was kept, or null when it is missing or unreadable. */
export function parseHeld(text: string | null | undefined): Held | null {
	const raw = text ? tryParseJson(text) : null;

	if (raw === null || !isRecord(raw)) return null;

	const block = asString(raw.block);
	const snapshot = parseSlimPins(raw.snapshot);

	if (block === undefined || !snapshot) return null;

	return { at: asNumber(raw.at) ?? 0, block, snapshot };
}

export interface HeldEntry {
	key: string;
	text: string;
}

/** Which kept blocks to remove, oldest first, while all of them together are over the cap. `keep` (the block just written) is never one of them. */
export function heldEvictions(entries: readonly HeldEntry[], keep: string): string[] {
	const blocks = entries
		.map(({ key, text }) => ({ at: parseHeld(text)?.at ?? 0, key, size: heldStoreSize(key, text) }))
		.sort((a, b) => a.at - b.at);
	const remove: string[] = [];

	let total = blocks.reduce((n, b) => n + b.size, 0);

	for (const b of blocks) {
		if (total <= HELD_BLOCKS_MAX_CHARS) break;

		if (b.key === keep) continue;

		remove.push(b.key);
		total -= b.size;
	}

	return remove;
}

/** The list the model has been told about at the end of `path`: the last pin note's list after the last folded compaction, else the block's list. */
export function heldBaseline(h: Held, path: readonly NoteMessage[]): BlockPin[] {
	let at = path.length - 1;

	while (at >= 0 && !isCompactionBoundary(path[at])) at--;

	const node = at >= 0 ? path[at] : undefined;
	const usable = node && blockCoversNode(h.at, node) ? path.slice(at + 1) : path;

	for (let i = usable.length - 1; i >= 0; i--) {
		const seen = usable[i].pinSeen;

		if (!usable[i].pinDelta || !seen) continue;

		const list = parseSlimPins(tryParseJson(seen) ?? undefined);

		if (list) return list;
	}

	return h.snapshot;
}

/** What changed since what the model has been told on this branch, as the note and the list for the next user message, or null when nothing changed. */
export function pinNoteSince(h: Held, path: readonly NoteMessage[], now: readonly BlockPin[]): PinNote | null {
	const { added, removed } = diffPins(heldBaseline(h, path), now);
	const note = pinDeltaNote(added, removed, now.length);

	return note ? { pinDelta: note, pinSeen: JSON.stringify(now.map(slimPin)) } : null;
}

/** Where the pins come from: the chat store (`GET /api/pins?conv=`). */
export interface PinsSource {
	pins(conv: string): Promise<BlockPin[]>;
}

/** Where the held blocks are kept, by key (`margin.pins.held.v1.<chat>`): the settings file. The client says how. */
export interface HeldStorage {
	read(key: string): Promise<string | null>;
	write(key: string, text: string): Promise<void>;
	remove(key: string): Promise<void>;
	/** Every kept block (the keys that start with HELD_PREFIX) with its text. */
	entries(): Promise<HeldEntry[]>;
}

export class HeldPins {
	private readonly held = new Map<string, Held>();
	private readonly loads = new Map<string, Promise<void>>();

	constructor(
		private readonly source: PinsSource,
		private readonly storage: HeldStorage,
		private readonly now: () => number = Date.now
	) {}

	private async build(conv: string): Promise<void> {
		const pins = await this.source.pins(conv);
		const key = `${HELD_PREFIX}${conv}`;
		// `at` is taken once the pins have arrived, as both old versions did (the app's `Date.now()` after `await readPins`, the CLI's `now()` after `store.pins`).
		// The clock is a constructor argument now (the CLI passes its own, the app the default), which is the only difference. A compaction node stamped while the
		// pins were being read is counted as folded into the block, and it is: the pins are read after it was written.
		const h: Held = { at: this.now(), block: pinsBlock(pins), snapshot: pins.map(slimPin) };

		this.held.set(conv, h);
		await this.storage.write(key, JSON.stringify(h));
		await this.evict(key);
	}

	/** Removes the oldest kept blocks while all of them are over the cap; `keep` stays. */
	async evict(keep: string): Promise<void> {
		for (const key of heldEvictions(await this.storage.entries(), keep)) await this.storage.remove(key);
	}

	/** This chat's block is held: the one kept for the chat if there is one (the same bytes as before), else built from the store's pins. Throws when the pins cannot be read; nothing is held then. */
	ensure(conv: string): Promise<void> {
		if (this.held.has(conv)) return Promise.resolve();

		let load = this.loads.get(conv);

		if (!load) {
			load = this.storage
				.read(`${HELD_PREFIX}${conv}`)
				.then((text) => {
					const kept = parseHeld(text);

					if (kept) this.held.set(conv, kept);
					else return this.build(conv);
				})
				.finally(() => this.loads.delete(conv));
			this.loads.set(conv, load);
		}

		return load;
	}

	/** A new block from the store's list now: called when a compaction finishes (the notes are folded into it). */
	rebuild(conv: string): Promise<void> {
		return this.build(conv);
	}

	/** The block for the chat's system message ('' when there are no pins, or they are not loaded yet). The same text on every call until the next rebuild. */
	block(conv: string): string {
		return this.held.get(conv)?.block ?? '';
	}

	/** When the block was built (ms), for the request's pin-note folding (undefined: none held). */
	builtAt(conv: string): number | undefined {
		return this.held.get(conv)?.at;
	}

	/** A deleted chat's block is not needed any more (what the client kept for it is its own to remove). */
	forget(conv: string): void {
		this.held.delete(conv);
	}

	/** What changed since what the model has been told on THIS branch, or null. The baseline is read from the path, never kept in one place, so a note is never lost. */
	async takeDelta(conv: string, path: readonly NoteMessage[] = []): Promise<PinNote | null> {
		await this.ensure(conv);

		const h = this.held.get(conv);

		return h ? pinNoteSince(h, path, await this.source.pins(conv)) : null;
	}
}
