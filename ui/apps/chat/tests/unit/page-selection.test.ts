// C-107: the export picker lists chats a page at a time, but "everything selected" must still mean every chat, not only the pages loaded.

import { describe, expect, it } from 'vitest';

import { chosen, newlyShown, restAfterToggleAll } from '#lib/utils/page-selection.ts';

const chat = (id: string) => ({ id });
const ids = (list: { id: string }[]) => list.map((c) => c.id);

describe('newlyShown', () => {
	it('keeps only rows never shown before, and remembers them', () => {
		const known = new Map([['a', chat('a')]]);

		expect(ids(newlyShown(known, [chat('a'), chat('b')]))).toEqual(['b']);
		expect([...known.keys()]).toEqual(['a', 'b']);
	});
});

describe('restAfterToggleAll', () => {
	it('ticking all with no search says the chats not loaded yet are chosen too', () => {
		expect(restAfterToggleAll(false, true, false)).toBe(true);
	});

	it('unticking all with no search says they are not', () => {
		expect(restAfterToggleAll(true, false, false)).toBe(false);
	});

	it('a search only touches the rows it shows, so the rest keeps its answer', () => {
		expect(restAfterToggleAll(true, false, true)).toBe(true);
		expect(restAfterToggleAll(false, true, true)).toBe(false);
	});
});

describe('chosen', () => {
	const known = new Map([chat('a'), chat('b'), chat('c')].map((c) => [c.id, c]));
	const every = [chat('a'), chat('b'), chat('c'), chat('d'), chat('e')];

	it('with the rest chosen, every chat but the ones the person unticked', () => {
		expect(ids(chosen(known, new Set(['a', 'c']), true, every))).toEqual(['a', 'c', 'd', 'e']);
	});

	it('with the rest not chosen, only the ticked chats the person has seen', () => {
		expect(ids(chosen(known, new Set(['b']), false, every))).toEqual(['b']);
	});

	it('with every chat already loaded, no extra read is needed', () => {
		expect(ids(chosen(known, new Set(['a', 'b']), true, null))).toEqual(['a', 'b']);
	});
});
