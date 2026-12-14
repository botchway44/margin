// Select and ask, S6: the words under an area on a text surface are read from the page itself (caretRangeFromPoint over the box), as ONE part, text only.
import { wordsUnder } from '#lib/utils/ask/words-under.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let root: HTMLDivElement;
let pre: HTMLPreElement;

beforeEach(() => {
	root = document.createElement('div');
	root.style.cssText = 'position:fixed;left:20px;top:20px;width:300px;height:200px;background:white';
	pre = document.createElement('pre');
	pre.setAttribute('data-ask-part', 'notes.txt');
	pre.setAttribute('data-ask-from', 'file');
	pre.setAttribute('data-ask-title', 'notes.txt');
	pre.style.cssText = 'margin:0;font:16px/20px monospace;height:200px';
	pre.textContent = ['alpha one', 'bravo two', 'charlie three', 'delta four', 'echo five'].join('\n');
	root.append(pre);
	document.body.append(root);
});

afterEach(() => root.remove());

const region = () => {
	const r = root.getBoundingClientRect();

	return { height: r.height, width: r.width, x: r.left, y: r.top };
};

describe('wordsUnder', () => {
	it('is the words of the lines the box covers, as one part', () => {
		// lines are 20px tall from y 20: alpha 20-40, bravo 40-60, charlie 60-80; the box is y 44 to 68
		const found = wordsUnder({ h: 0.12, w: 0.9, x: 0.02, y: 0.12 }, region(), null);

		expect(found?.id).toBe('notes.txt');
		expect(found?.quoted).toContain('bravo two');
		expect(found?.quoted).toContain('charlie');
		expect(found?.quoted).not.toContain('alpha');
		expect(found?.quoted).not.toContain('echo');
	});

	it('is nothing for a box over empty space below the words', () => {
		pre.textContent = 'only line';

		expect(wordsUnder({ h: 0.2, w: 0.8, x: 0.1, y: 0.6 }, region(), null)).toBeNull();
	});

	it('looks through a shield laid over the page, and puts it back', () => {
		const shield = document.createElement('div');

		shield.style.cssText = 'position:absolute;inset:0;z-index:5;pointer-events:auto';
		root.append(shield);

		expect(wordsUnder({ h: 0.12, w: 0.9, x: 0.02, y: 0.12 }, region(), shield)?.quoted).toContain('bravo');
		expect(shield.style.visibility).toBe('');
	});

	it('leaves no selection behind', () => {
		wordsUnder({ h: 0.12, w: 0.9, x: 0.02, y: 0.12 }, region(), null);

		expect(window.getSelection()?.toString()).toBe('');
	});
});
