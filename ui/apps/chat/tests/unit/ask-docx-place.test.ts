// Where words in a Word file are (docs/plans/select-and-ask.md 3.1, 3.7): a Word file has no pages we can trust, so a selection is "paragraphs 2-3 under
// 'Budget'". Paragraphs are the lines of the part's text (one paragraph, one line), counted from 1; the heading is the nearest one at or above the first paragraph.
import { placeText } from '#lib/services/ask-parts.ts';
import { itemFromFile, itemFromRange } from '#lib/utils/ask/place.ts';
import type { AskRange } from '#lib/utils/selection/text-range.ts';
import { describe, expect, it } from 'vitest';

const PARAS = [
	'Plan',
	'This is the introduction.',
	'Budget',
	'Rent: 1,240.00',
	'Utilities: 310.50',
	'Later',
	'The end.'
];
const TEXT = PARAS.map((x) => `${x}\n`).join('');
const HEADINGS = [
	{ at: 1, text: 'Plan' },
	{ at: 3, text: 'Budget' },
	{ at: 6, text: 'Later' }
];
const range = (quoted: string, extra: Partial<AskRange> = {}): AskRange => {
	const start = TEXT.indexOf(quoted);

	return {
		end: start + quoted.length,
		from: 'docx',
		headings: HEADINGS,
		id: 'work/plan.docx',
		quoted,
		rect: { bottom: 0, left: 0, right: 0, top: 0 },
		start,
		text: TEXT,
		title: 'plan.docx',
		where: 'work/plan.docx',
		...extra
	};
};

describe('words in a Word file', () => {
	it('say the paragraphs and the heading above them', () => {
		const item = itemFromRange(range('Rent: 1,240.00\nUtilities: 310.50'), 'a');

		expect(item.at).toMatchObject({ heading: 'Budget', paragraphs: [4, 5] });
		expect(item.at.lines).toBeUndefined();
		expect(item.source).toMatchObject({
			from: 'docx',
			label: 'a file in Margin',
			title: 'plan.docx',
			where: 'work/plan.docx'
		});
		expect(placeText(item.at)).toBe('paragraphs 4-5 under "Budget"');
	});

	it('say one paragraph by its number, and a heading that is itself the first paragraph is its own place', () => {
		expect(placeText(itemFromRange(range('This is the introduction.'), 'a').at)).toBe(
			'paragraph 2 under "Plan"'
		);
		expect(placeText(itemFromRange(range('Budget'), 'b').at)).toBe('paragraph 3 under "Budget"');
	});

	it('take no heading when none lies above', () => {
		const item = itemFromRange(range('Plan', { headings: [{ at: 3, text: 'Budget' }] }), 'a');

		expect(item.at.heading).toBeUndefined();
		expect(item.at.paragraphs).toEqual([1, 1]);
	});

	it('keep the offsets so the marker can be put back, and clip a long heading', () => {
		const item = itemFromRange(
			range('Rent: 1,240.00', { headings: [{ at: 1, text: 'h'.repeat(500) }] }),
			'a'
		);

		expect(item.at.start).toBe(TEXT.indexOf('Rent'));
		expect(item.at.heading).toHaveLength(120);
	});

	it('a range that ends right after a paragraph break stays on that paragraph', () => {
		const start = TEXT.indexOf('Rent');
		const item = itemFromRange(
			range('Rent: 1,240.00', { end: start + 'Rent: 1,240.00\n'.length }),
			'a'
		);

		expect(item.at.paragraphs).toEqual([4, 4]);
	});
});

describe('a whole Word file', () => {
	it('is one file card covering every paragraph, from docx', () => {
		const item = itemFromFile(
			{ from: 'docx', name: 'plan.docx', path: 'work/plan.docx', text: TEXT, version: '1:2' },
			'f'
		);

		expect(item.kind).toBe('file');
		expect(item.at).toEqual({ paragraphs: [1, 7] });
		expect(item.source).toMatchObject({ from: 'docx', version: '1:2' });
		expect(item.quote?.startsWith('Plan\nThis is')).toBe(true);
	});
});
