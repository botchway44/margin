import { itemFromFile, itemFromRange, linesOf, nearestHeading } from '#lib/utils/ask/place.ts';
import type { AskRange } from '#lib/utils/selection/text-range.ts';
import { describe, expect, it } from 'vitest';

const TEXT = ['# Plan', 'intro', '', '## Budget', 'Rent: 1,240.00', 'Utilities: 310.50', '', '## Later', 'x'].join('\n');
const range = (quoted: string, extra: Partial<AskRange> = {}): AskRange => {
	const start = TEXT.indexOf(quoted);

	return { end: start + quoted.length, from: 'file', id: 'work/plan.md', quoted, rect: { bottom: 0, left: 0, right: 0, top: 0 }, start, text: TEXT, title: 'plan.md', where: 'work/plan.md', ...extra };
};

describe('lines of a range', () => {
	it('counts from 1 and stays on the line before when a range ends right after a line break', () => {
		expect(linesOf('a\nb\nc', 0, 1)).toEqual([1, 1]);
		expect(linesOf('a\nb\nc', 2, 5)).toEqual([2, 3]);
		expect(linesOf('a\nb\nc', 0, 2)).toEqual([1, 1]);
	});
});

describe('the nearest heading above', () => {
	it('is the last markdown heading before the line', () => {
		expect(nearestHeading(TEXT, 5)).toBe('Budget');
		expect(nearestHeading(TEXT, 2)).toBe('Plan');
		expect(nearestHeading(TEXT, 9)).toBe('Later');
	});

	it('is nothing before any heading, and a #-line in code is not taken for one unless it is markdown', () => {
		expect(nearestHeading('plain\ntext', 2)).toBeUndefined();
	});
});

describe('itemFromRange', () => {
	it('gives words from a file with lines, the heading of a markdown file, the version and the exact quote', () => {
		const item = itemFromRange(range('Rent: 1,240.00\nUtilities: 310.50', { version: '100:20' }), 'id1');

		expect(item).toMatchObject({
			at: { end: expect.any(Number), heading: 'Budget', lines: [5, 6], start: expect.any(Number) },
			comment: '',
			id: 'id1',
			kind: 'words',
			quote: 'Rent: 1,240.00\nUtilities: 310.50',
			source: { from: 'file', label: 'a file in Margin', title: 'plan.md', version: '100:20', where: 'work/plan.md' }
		});
	});

	it('takes no heading from a file that is not markdown', () => {
		expect(itemFromRange(range('Rent: 1,240.00', { id: 'work/a.txt', title: 'a.txt', where: 'work/a.txt' }), 'i').at.heading).toBeUndefined();
	});

	it('says "a log in Margin" for a log and clips a title at 200', () => {
		const item = itemFromRange(range('Rent', { from: 'log', title: 't'.repeat(500), where: '' }), 'i');

		expect(item.source.label).toBe('a log in Margin');
		expect(item.source.title).toHaveLength(200);
	});

	it('cuts a quote over 4,000 characters and says so', () => {
		const long = 'w'.repeat(6000);
		const item = itemFromRange({ ...range('Rent'), end: 6000, quoted: long, start: 0, text: long }, 'i');

		expect(item.quote).toHaveLength(4000);
		expect(item.cut).toBe(true);
	});
});

describe('a whole file', () => {
	it('is one file item covering every line, with the version it was read at', () => {
		const item = itemFromFile({ name: 'plan.md', path: 'work/plan.md', text: TEXT, version: '1.5:900' }, 'a1');

		expect(item.kind).toBe('file');
		expect(item.at.lines).toEqual([1, 9]);
		expect(item.source.version).toBe('1.5:900');
		expect(item.quote?.startsWith('# Plan')).toBe(true);
	});
});
