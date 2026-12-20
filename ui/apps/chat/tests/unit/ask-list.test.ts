import { ASK_LIMITS } from '#lib/constants/ask.constants.ts';
import type { AskItem } from '#lib/types/index.ts';
import { addItem, askTokens, moveItem, removeItem, setComment } from '#lib/utils/ask/list.ts';
import { describe, expect, it } from 'vitest';

const item = (id: string, extra: Partial<AskItem> = {}): AskItem => ({
	at: { lines: [1, 1] },
	comment: '',
	id,
	kind: 'words',
	quote: `words of ${id}`,
	source: { from: 'file', label: 'a file in Margin', title: 'plan.md', where: 'plan.md' },
	...extra
});
const ids = (items: AskItem[]) => items.map((i) => i.id);
const added = (items: AskItem[], next: AskItem): AskItem[] => {
	const result = addItem(items, next);

	if (!result.ok) throw new Error(`refused: ${result.reason}`);

	return result.items;
};

describe('the list of selected things', () => {
	it('adds in order and never changes the list it was given', () => {
		const first = added([], item('a'));
		const second = added(first, item('b'));

		expect(ids(first)).toEqual(['a']);
		expect(ids(second)).toEqual(['a', 'b']);
	});

	it('removes by id, and an id that is not there changes nothing', () => {
		const list = added(added([], item('a')), item('b'));

		expect(ids(removeItem(list, 'a'))).toEqual(['b']);
		expect(removeItem(list, 'zzz')).toBe(list);
	});

	it('moves an item to a place; the numbers are the places, so everything renumbers at once', () => {
		const list = ['a', 'b', 'c', 'd'].reduce((l, id) => added(l, item(id)), [] as AskItem[]);

		expect(ids(moveItem(list, 'd', 0))).toEqual(['d', 'a', 'b', 'c']);
		expect(ids(moveItem(list, 'a', 2))).toEqual(['b', 'c', 'a', 'd']);
		// a place past either end stops at the end
		expect(ids(moveItem(list, 'a', 99))).toEqual(['b', 'c', 'd', 'a']);
		expect(ids(moveItem(list, 'c', -5))).toEqual(['c', 'a', 'b', 'd']);
		expect(moveItem(list, 'nope', 1)).toBe(list);
	});

	it('keeps a comment up to its cap', () => {
		const list = added([], item('a'));
		const long = 'x'.repeat(ASK_LIMITS.MAX_COMMENT + 50);

		expect(setComment(list, 'a', 'is this right')[0].comment).toBe('is this right');
		expect(setComment(list, 'a', long)[0].comment).toHaveLength(ASK_LIMITS.MAX_COMMENT);
	});

	it('refuses the 21st item, with a reason, and says nothing is dropped silently', () => {
		let list: AskItem[] = [];

		for (let i = 0; i < ASK_LIMITS.MAX_ITEMS; i++) list = added(list, item(`i${i}`, { quote: 'a' }));

		const result = addItem(list, item('one-more'));

		expect(result).toMatchObject({ ok: false, reason: 'items' });
	});

	it('refuses a 7th picture', () => {
		const picture = { height: 10, url: 'data:image/png;base64,AAAA', width: 10 };

		let list: AskItem[] = [];

		for (let i = 0; i < ASK_LIMITS.MAX_PICTURES; i++) list = added(list, item(`p${i}`, { kind: 'area', picture, quote: undefined }));

		expect(addItem(list, item('p7', { kind: 'area', picture, quote: undefined }))).toMatchObject({ ok: false, reason: 'pictures' });
		// words still go in
		expect(addItem(list, item('w')).ok).toBe(true);
	});

	it('cuts one quote at 4,000 characters and says so', () => {
		const result = addItem([], item('a', { quote: 'y'.repeat(10_000) }));

		expect(result.ok).toBe(true);

		if (!result.ok) return;

		expect(result.items[0].quote).toHaveLength(ASK_LIMITS.MAX_QUOTE);
		expect(result.items[0].cut).toBe(true);
	});

	it('keeps all quotes together within 24,000 characters: the quote that would pass it is cut, and once there is no room it is refused', () => {
		let list: AskItem[] = [];

		for (let i = 0; i < 6; i++) list = added(list, item(`q${i}`, { quote: 'z'.repeat(ASK_LIMITS.MAX_QUOTE) }));

		expect(list.reduce((n, i) => n + (i.quote?.length ?? 0), 0)).toBe(ASK_LIMITS.MAX_TOTAL);

		const over = addItem(list, item('late', { quote: 'late words' }));

		expect(over).toMatchObject({ ok: false, reason: 'characters' });

		const room = addItem(list.slice(0, 5), item('fit', { quote: 'z'.repeat(ASK_LIMITS.MAX_QUOTE) }));

		expect(room.ok).toBe(true);
	});
});

describe('the token line above the cards', () => {
	it('counts the words and comments by characters and each picture at its measured size', () => {
		const picture = { height: 10, url: 'data:image/png;base64,AAAA', width: 10 };

		expect(askTokens([])).toBe(0);
		expect(askTokens([item('a', { quote: 'x'.repeat(3500) })])).toBe(1000);
		expect(askTokens([item('a', { comment: 'y'.repeat(350), kind: 'area', picture, quote: undefined })])).toBe(100 + 1300);
	});
});
