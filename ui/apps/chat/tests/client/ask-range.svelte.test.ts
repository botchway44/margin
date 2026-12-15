// The ONE selection helper reads a selection for Ask (docs/plans/select-and-ask.md 3.3): inside ONE [data-ask-part] it gives the exact words and
// offsets that equal the part's own text; across two parts it is refused; across the part's edge by spacing only it is cut back.
import { askRangeFromSelection } from '#lib/utils/selection/text-range.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let root: HTMLDivElement;

const part = (id: string, from: string, text: string) => {
	const el = document.createElement('pre');

	el.setAttribute('data-ask-part', id);
	el.setAttribute('data-ask-from', from);
	el.setAttribute('data-ask-title', `title of ${id}`);
	el.textContent = text;
	root.append(el);

	return el;
};

function select(startNode: Node, startOffset: number, endNode: Node, endOffset: number): Selection {
	const range = document.createRange();

	range.setStart(startNode, startOffset);
	range.setEnd(endNode, endOffset);

	const selection = window.getSelection()!;

	selection.removeAllRanges();
	selection.addRange(range);

	return selection;
}

beforeEach(() => {
	root = document.createElement('div');
	document.body.append(root);
});

afterEach(() => {
	window.getSelection()?.removeAllRanges();
	root.remove();
});

describe('askRangeFromSelection', () => {
	it('gives the part, what it is, the exact words and offsets that equal the text\'s own', () => {
		const text = 'alpha beta\ngamma delta\nepsilon';
		const el = part('notes/plan.md', 'file', text);
		const result = askRangeFromSelection(select(el.firstChild!, 6, el.firstChild!, 16));

		expect(result.ok).toBe(true);

		if (!result.ok) return;

		expect(result.range).toMatchObject({ from: 'file', id: 'notes/plan.md', quoted: 'beta\ngamma', title: 'title of notes/plan.md' });
		expect(text.slice(result.range.start, result.range.end)).toBe('beta\ngamma');
		expect(result.range.text).toBe(text);
	});

	it('refuses a selection that runs from one part into another', () => {
		const a = part('a.md', 'file', 'first part words');
		const b = part('b.md', 'file', 'second part words');

		expect(askRangeFromSelection(select(a.firstChild!, 3, b.firstChild!, 4))).toEqual({ ok: false, reason: 'two-parts' });
	});

	it('cuts a selection back to the part when it spills over the edge by spacing only', () => {
		const a = part('a.md', 'file', 'first part');
		const gap = document.createTextNode('   ');

		root.append(gap);

		const result = askRangeFromSelection(select(a.firstChild!, 0, gap, 3));

		expect(result.ok).toBe(true);

		if (!result.ok) return;

		expect(result.range.quoted).toBe('first part');
	});

	it('refuses a selection outside any part, and an empty one', () => {
		const stray = document.createElement('p');

		stray.textContent = 'not a part';
		root.append(stray);

		expect(askRangeFromSelection(select(stray.firstChild!, 0, stray.firstChild!, 4))).toEqual({ ok: false, reason: 'outside' });
		expect(askRangeFromSelection(null)).toEqual({ ok: false, reason: 'empty' });
	});

	it('does not read a pin part or a note part (each action reads only its own)', () => {
		const pin = document.createElement('div');

		pin.setAttribute('data-pin-part', 'body');
		pin.setAttribute('data-pin-msg', 'm1');
		pin.setAttribute('data-pin-from', 'you');
		pin.textContent = 'a message';
		root.append(pin);

		expect(askRangeFromSelection(select(pin.firstChild!, 0, pin.firstChild!, 5))).toEqual({ ok: false, reason: 'outside' });
	});

	it('takes the words and takes out invisible and direction characters', () => {
		const el = part('x.txt', 'file', 'ab‮cd​ef');
		const result = askRangeFromSelection(select(el.firstChild!, 0, el.firstChild!, 8));

		expect(result.ok && result.range.quoted).toBe('abcdef');
	});

	it('reads an attachment page: where it came from and which page', () => {
		const el = part('attachment:m1:0:4', 'attachment', 'Total 1,240.00');

		el.setAttribute('data-ask-page', '2');

		const result = askRangeFromSelection(select(el.firstChild!, 0, el.firstChild!, 5));

		expect(result.ok && result.range).toMatchObject({ from: 'attachment', id: 'attachment:m1:0:4', page: 2, quoted: 'Total' });
	});
});
