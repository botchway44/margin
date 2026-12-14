// Ask look S8a (real browser): selected words get one dashed blue box per line, drawn BESIDE the part (never in it), and one bubble at the right edge.
import '../../src/app.css';
import AskWordMarksHarness from './components/AskWordMarksHarness.svelte';
import { askStore } from '#lib/stores/ask.svelte.ts';
import { tick } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';

afterEach(() => (askStore.hovered = null));

async function settled() {
	await tick();
	await new Promise((r) => setTimeout(r, 50));
	await tick();
}

const boxes = () => [...document.querySelectorAll<HTMLElement>('[data-testid=ask-mark]')];

describe('word marks', () => {
	it('a two-line selection gives two dashed boxes at the lines rects, level with the text', async () => {
		render(AskWordMarksHarness, { from: 0, to: 9 });
		await settled();
		const part = document.querySelector<HTMLElement>('[data-ask-part]') as HTMLElement;
		const first = boxes();

		expect(first).toHaveLength(2);
		expect(getComputedStyle(first[0]).borderTopStyle).toBe('dashed');
		expect(getComputedStyle(first[0]).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
		// each line is 20 px tall: the first box starts at the top of the first line (the glyphs' own box plus 2 px of padding), the second one line lower
		const pre = part.getBoundingClientRect();
		const a = first[0].getBoundingClientRect();
		const b = first[1].getBoundingClientRect();

		expect(a.top).toBeGreaterThanOrEqual(pre.top - 3);
		expect(a.top).toBeLessThanOrEqual(pre.top + 1);
		expect(b.top - a.top).toBeCloseTo(20, 0);
		expect(a.height).toBeGreaterThan(16);
		expect(a.height).toBeLessThan(26);
	});

	it('the marks and the bubble are outside the part: its text is exactly the file', async () => {
		render(AskWordMarksHarness, { from: 0, to: 9 });
		await settled();
		const part = document.querySelector<HTMLElement>('[data-ask-part]') as HTMLElement;

		expect(part.textContent).toBe('aaaa\nbbbb\ncccc\n');
		expect(part.querySelector('[data-testid=ask-bubble]')).toBeNull();
		expect(document.querySelectorAll('[data-testid=ask-bubble]')).toHaveLength(1);
	});

	it('the bubble sits at the right edge of the frame, level with the first box', async () => {
		render(AskWordMarksHarness, { from: 5, to: 9 });
		await settled();
		const frame = (
			document.querySelector('[data-testid=frame]') as HTMLElement
		).getBoundingClientRect();
		const bubble = (
			document.querySelector('[data-testid=ask-bubble]') as HTMLElement
		).getBoundingClientRect();
		const box = boxes()[0].getBoundingClientRect();

		expect(frame.right - bubble.right).toBeLessThan(8);
		expect(bubble.top).toBeCloseTo(box.top, 0);
	});

	it('pointing at the card makes its mark solid, and the empty line end is not marked', async () => {
		render(AskWordMarksHarness, { from: 0, to: 5 });
		await settled();

		expect(boxes()).toHaveLength(1);
		expect(getComputedStyle(boxes()[0]).borderTopStyle).toBe('dashed');
		askStore.hovered = 'one';
		await settled();
		expect(getComputedStyle(boxes()[0]).borderTopStyle).toBe('solid');
	});
});

// the colours must read in dark mode too (review of #745): the digit on the bubble, and the dashed outline against the page
function channels(color: string): [number, number, number] {
	const canvas = document.createElement('canvas');

	canvas.width = canvas.height = 1;

	const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;

	ctx.fillStyle = color;
	ctx.fillRect(0, 0, 1, 1);

	const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;

	return [r, g, b];
}

const luminance = ([r, g, b]: [number, number, number]) => {
	const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);

	return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a: string, b: string) => {
	const [hi, lo] = [luminance(channels(a)), luminance(channels(b))].sort((x, y) => y - x);

	return (hi + 0.05) / (lo + 0.05);
};

describe.each(['', 'dark'])('contrast of the ask colours (theme "%s")', (theme) => {
	it('the number on the bubble is readable (4.5:1) and the dashed outline is visible on the page (3:1)', async () => {
		document.documentElement.classList.toggle('dark', theme === 'dark');

		try {
			render(AskWordMarksHarness, { from: 0, to: 9 });
			await settled();

			const bubble = getComputedStyle(document.querySelector('[data-testid=ask-bubble]') as HTMLElement);
			const edge = getComputedStyle(boxes()[0]).borderTopColor;
			const page = getComputedStyle(document.body).backgroundColor;

			expect(contrast(bubble.backgroundColor, bubble.color)).toBeGreaterThanOrEqual(4.5);
			expect(contrast(edge, page === 'rgba(0, 0, 0, 0)' ? (theme === 'dark' ? '#0a0a0a' : '#ffffff') : page)).toBeGreaterThanOrEqual(3);
		} finally {
			document.documentElement.classList.remove('dark');
		}
	});
});
