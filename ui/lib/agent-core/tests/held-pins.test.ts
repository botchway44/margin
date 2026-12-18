// The held pins block, over in-memory ports. Every number and decision is worked out by hand.
import { describe, expect, it } from 'vitest';
import { HELD_BLOCKS_MAX_CHARS, HELD_PREFIX, HeldPins, heldBaseline, heldEvictions, heldStoreSize, parseHeld, pinNoteSince, type BlockPin, type HeldEntry, type HeldStorage, type NoteMessage } from '../src/index.js';

const pin = (id: string, text: string): BlockPin => ({ from: 'you', id, kind: 'hand', text, tool: null });

/** A settings file in memory. */
function memory(initial: Record<string, string> = {}): { storage: HeldStorage; files: Record<string, string>; writes: string[]; removes: string[] } {
	const files = { ...initial };
	const writes: string[] = [];
	const removes: string[] = [];

	return {
		files,
		removes,
		storage: {
			entries: async () => Object.entries(files).map(([key, text]) => ({ key, text })),
			read: async (key) => files[key] ?? null,
			remove: async (key) => {
				removes.push(key);
				delete files[key];
			},
			write: async (key, text) => {
				writes.push(key);
				files[key] = text;
			}
		},
		writes
	};
}

describe('heldStoreSize', () => {
	it('is 5 for the line plus the JSON of key and value, one per ASCII character', () => {
		// "k" and "v" with their quotes are 6 characters
		expect(heldStoreSize('k', 'v')).toBe(11);
	});

	it('counts every non-ASCII UTF-16 unit as 6 (\\uXXXX): é is 6, an emoji (two units) is 12', () => {
		expect(heldStoreSize('k', 'é')).toBe(5 + 3 + (2 + 6));
		expect(heldStoreSize('k', '😀')).toBe(5 + 3 + (2 + 12));
	});

	it('counts an inner quote as the two characters \\"', () => {
		expect(heldStoreSize('k', 'a"b')).toBe(5 + 3 + (2 + 4));
	});
});

describe('parseHeld', () => {
	it('reads a kept block, slims its pins, and gives 0 for a missing time', () => {
		const text = JSON.stringify({ block: 'B', snapshot: [{ from: 'you', id: 'p1', kind: 'hand', label: 'x', text: 'T', tool: null, extra: 1 }] });

		expect(parseHeld(text)).toEqual({ at: 0, block: 'B', snapshot: [pin('p1', 'T')] });
	});

	it('drops pins that do not read as pins, and refuses what is not a block', () => {
		const text = JSON.stringify({ at: 7, block: 'B', snapshot: [{ id: 'p1' }, { from: 'bot', id: 'p2', kind: 'hand', text: 'x' }, { from: 'web', id: 'p3', kind: 'auto', text: 'ok', tool: 5 }] });

		expect(parseHeld(text)).toEqual({ at: 7, block: 'B', snapshot: [{ from: 'web', id: 'p3', kind: 'auto', text: 'ok', tool: null }] });
		expect([parseHeld(null), parseHeld(undefined), parseHeld(''), parseHeld('nope'), parseHeld('[]'), parseHeld('{"block":"x"}'), parseHeld('{"snapshot":[]}')]).toEqual([null, null, null, null, null, null, null]);
	});
});

describe('heldEvictions (the pin eviction rule)', () => {
	const entry = (id: string, at: number, size: number): HeldEntry => ({ key: `${HELD_PREFIX}${id}`, text: JSON.stringify({ at, block: 'x'.repeat(size), snapshot: [] }) });

	it('removes nothing while the blocks fit in 1 MiB', () => {
		expect(heldEvictions([entry('a', 1, 400_000), entry('b', 2, 400_000)], `${HELD_PREFIX}b`)).toEqual([]);
	});

	it('removes the OLDEST first until what is left fits: three of about 450 KB are 1.35 MB, taking the oldest leaves 0.9 MB', () => {
		const entries = [entry('new', 30, 450_000), entry('old', 10, 450_000), entry('mid', 20, 450_000)];

		expect(HELD_BLOCKS_MAX_CHARS).toBe(1_048_576);
		expect(heldEvictions(entries, `${HELD_PREFIX}new`)).toEqual([`${HELD_PREFIX}old`]);
	});

	it('never removes the block just written, even when it is the oldest: the next oldest goes instead', () => {
		const entries = [entry('keep', 1, 450_000), entry('b', 20, 450_000), entry('c', 30, 450_000)];

		expect(heldEvictions(entries, `${HELD_PREFIX}keep`)).toEqual([`${HELD_PREFIX}b`]);
	});

	it('counts the way the store counts: a CJK block takes six times its length', () => {
		// 100,000 CJK characters are 600,000 in the file; two of them are 1.2 MB, over the cap
		const cjk = (id: string, at: number): HeldEntry => ({ key: `${HELD_PREFIX}${id}`, text: JSON.stringify({ at, block: '漢'.repeat(100_000), snapshot: [] }) });

		expect(heldEvictions([cjk('a', 1), cjk('b', 2)], `${HELD_PREFIX}b`)).toEqual([`${HELD_PREFIX}a`]);
	});
});

describe('what the model has been told', () => {
	const held = { at: 100, block: 'B', snapshot: [pin('1', 'one')] };
	const note = (id: string, seen: BlockPin[], extra: Partial<NoteMessage> = {}): NoteMessage => ({ pinDelta: 'n', pinSeen: JSON.stringify(seen), timestamp: 50, ...extra });

	it('starts from the block\'s list when no message carries a note', () => {
		expect(heldBaseline(held, [{ timestamp: 1 }, { timestamp: 2 }])).toEqual([pin('1', 'one')]);
	});

	it('takes the list of the LAST note on the path', () => {
		const path = [note('a', [pin('1', 'one'), pin('2', 'two')]), note('b', [pin('1', 'one'), pin('3', 'three')])];

		expect(heldBaseline(held, path)).toEqual([pin('1', 'one'), pin('3', 'three')]);
	});

	it('looks past a note that cannot be read', () => {
		const path = [note('a', [pin('2', 'two')]), { pinDelta: 'n', pinSeen: 'not json' }];

		expect(heldBaseline(held, path)).toEqual([pin('2', 'two')]);
	});

	it('forgets the notes before a compaction the block was rebuilt after (at 100 >= 90), and keeps them when the block is older (at 100 < 120)', () => {
		const compaction = (timestamp: number): NoteMessage => ({ content: 'summary', timestamp, type: 'compaction' });
		const before = note('a', [pin('9', 'old note list')]);

		expect(heldBaseline(held, [before, compaction(90)])).toEqual([pin('1', 'one')]);
		expect(heldBaseline(held, [before, compaction(120)])).toEqual([pin('9', 'old note list')]);
	});

	it('tells nothing when nothing changed, and the new pin and the new list when one was added', () => {
		expect(pinNoteSince(held, [], [pin('1', 'one')])).toBeNull();

		const told = pinNoteSince(held, [], [pin('1', 'one'), pin('2', 'two')]);

		expect(told?.pinDelta).toContain('two');
		expect(JSON.parse(told?.pinSeen ?? 'null')).toEqual([pin('1', 'one'), pin('2', 'two')]);
	});

	it('tells a removal', () => {
		expect(pinNoteSince(held, [], [])?.pinDelta).toContain('one');
	});
});

describe('HeldPins', () => {
	it('builds the block from the store\'s pins, keeps it under the chat\'s key, and the next run finds the same bytes', async () => {
		const mem = memory();
		let pins = [pin('1', 'the budget is 48,500 cedis')];
		const first = new HeldPins({ pins: async () => pins }, mem.storage, () => 500);

		await first.ensure('c');
		expect(first.block('c')).toContain('the budget is 48,500 cedis');
		expect(first.builtAt('c')).toBe(500);
		expect(Object.keys(mem.files)).toEqual([`${HELD_PREFIX}c`]);

		pins = [pin('1', 'changed behind its back')];

		const next = new HeldPins({ pins: async () => pins }, mem.storage, () => 900);

		await next.ensure('c');
		expect(next.block('c')).toBe(first.block('c'));
		expect(next.builtAt('c')).toBe(500);
	});

	it('writes the block with at first, then block, then snapshot (the bytes of the settings file)', async () => {
		const mem = memory();

		await new HeldPins({ pins: async () => [] }, mem.storage, () => 5).ensure('c');
		expect(mem.files[`${HELD_PREFIX}c`]).toBe('{"at":5,"block":"","snapshot":[]}');
	});

	it('builds once when two callers ask at the same time', async () => {
		let reads = 0;
		const held = new HeldPins({ pins: async () => { reads++; return []; } }, memory().storage);

		await Promise.all([held.ensure('c'), held.ensure('c')]);
		expect(reads).toBe(1);
	});

	it('holds nothing and throws when the pins cannot be read, then builds when they can', async () => {
		let down = true;
		const held = new HeldPins({ pins: async () => { if (down) throw new Error('store down'); return [pin('1', 'a')]; } }, memory().storage);

		await expect(held.ensure('c')).rejects.toThrow('store down');
		expect(held.block('c')).toBe('');
		expect(held.builtAt('c')).toBeUndefined();
		down = false;
		await held.ensure('c');
		expect(held.block('c')).toContain('a');
	});

	it('rebuilds on request (after a compaction) and removes the oldest kept blocks when the file is over the cap', async () => {
		const big = (at: number) => JSON.stringify({ at, block: 'x'.repeat(600_000), snapshot: [] });
		const mem = memory({ [`${HELD_PREFIX}old1`]: big(1), [`${HELD_PREFIX}old2`]: big(2) });
		const held = new HeldPins({ pins: async () => [pin('1', 'fact')] }, mem.storage, () => 1000);

		await held.rebuild('c');
		// 600 KB + 600 KB + about 100 bytes is over 1 MiB: the oldest (at 1) goes, the one just written stays
		expect(mem.removes).toEqual([`${HELD_PREFIX}old1`]);
		expect(Object.keys(mem.files).sort()).toEqual([`${HELD_PREFIX}c`, `${HELD_PREFIX}old2`]);
	});

	it('is empty when the chat has no pins, and tells the delta once pins appear', async () => {
		let pins: BlockPin[] = [];
		const held = new HeldPins({ pins: async () => pins }, memory().storage, () => 1);

		expect(await held.takeDelta('c')).toBeNull();
		expect(held.block('c')).toBe('');
		pins = [pin('1', 'a fact')];
		expect((await held.takeDelta('c'))?.pinDelta).toContain('a fact');
	});

	it('forgets a deleted chat', async () => {
		const held = new HeldPins({ pins: async () => [pin('1', 'a')] }, memory().storage);

		await held.ensure('c');
		held.forget('c');
		expect(held.builtAt('c')).toBeUndefined();
	});
});
