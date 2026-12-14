// Select and ask, S2 (real browser): the stage over a picture gives a box or strokes as fractions, lets everything through with Select, takes the touch only
// while Area or Draw is on, and works from the keyboard.
import '../../src/app.css';
import AskStageHarness from './components/AskStageHarness.svelte';
import { ASK_PICTURE } from '#lib/constants/ask.constants.ts';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const fresh = () => ({ added: 0, exits: 0, areas: [] as { x: number; y: number; w: number; h: number }[], notes: [] as string[], opened: [] as string[] });

async function frame() {
	const el = document.querySelector<HTMLElement>('[data-testid=harness]');

	if (!el) throw new Error('no harness');

	await tick();

	return el.getBoundingClientRect();
}

function pointer(type: string, x: number, y: number, pointerId = 1) {
	const layer = document.querySelector<HTMLElement>('[data-testid=ask-layer]');

	if (!layer) throw new Error('no layer');

	layer.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, isPrimary: pointerId === 1, pointerId, pointerType: 'mouse' }));
}

describe('Select leaves the picture alone', () => {
	it('has no layer that takes events, and the stage itself takes none', async () => {
		render(AskStageHarness, { log: fresh(), mode: 'select' });
		await frame();

		expect(document.querySelector('[data-testid=ask-layer]')).toBeNull();
		expect(getComputedStyle(document.querySelector('[data-testid=ask-stage]') as HTMLElement).pointerEvents).toBe('none');
	});
});

describe('Area', () => {
	it('a drag gives the box as fractions of the picture, from any corner', async () => {
		const log = fresh();

		render(AskStageHarness, { log, mode: 'area' });
		const r = await frame();

		pointer('pointerdown', r.left + 300, r.top + 150);
		pointer('pointermove', r.left + 200, r.top + 100);
		pointer('pointerup', r.left + 100, r.top + 50);

		expect(log.areas).toHaveLength(1);
		expect(log.areas[0].x).toBeCloseTo(0.25, 2);
		expect(log.areas[0].y).toBeCloseTo(0.25, 2);
		expect(log.areas[0].w).toBeCloseTo(0.5, 2);
		expect(log.areas[0].h).toBeCloseTo(0.5, 2);
	});

	it('takes the touch (touch-action none) only while Area is on, and is a labelled, focusable region', async () => {
		render(AskStageHarness, { log: fresh(), mode: 'area' });
		await frame();
		const layer = document.querySelector<HTMLElement>('[data-testid=ask-layer]') as HTMLElement;

		expect(getComputedStyle(layer).touchAction).toBe('none');
		expect(layer.getAttribute('role')).toBe('application');
		expect(layer.getAttribute('aria-label')).toMatch(/Area tool on plan\.png/);
		expect(layer.tabIndex).toBe(0);
	});

	it('a click, or a box under 8 pixels, makes nothing', async () => {
		const log = fresh();

		render(AskStageHarness, { log, mode: 'area' });
		const r = await frame();

		pointer('pointerdown', r.left + 50, r.top + 50);
		pointer('pointerup', r.left + 50, r.top + 50);
		pointer('pointerdown', r.left + 50, r.top + 50);
		pointer('pointermove', r.left + 54, r.top + 120);
		pointer('pointerup', r.left + 54, r.top + 120);

		expect(log.areas).toHaveLength(0);
		expect(log.notes).toEqual(['Drag a bigger box.']);
	});

	it('the keyboard makes a box: arrows move the cross, Enter starts, arrows grow, Enter finishes, Escape cancels', async () => {
		const log = fresh();

		render(AskStageHarness, { log, mode: 'area' });
		await frame();
		const layer = document.querySelector<HTMLElement>('[data-testid=ask-layer]') as HTMLElement;

		layer.focus();
		await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{ArrowUp}'); // from the middle (200, 100): 180, 90
		await userEvent.keyboard('{Enter}');
		await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}{ArrowDown}{ArrowDown}'); // +50, +20
		expect(document.querySelector('[data-testid=ask-rubber]')).not.toBeNull();
		await userEvent.keyboard('{Enter}');

		expect(log.areas).toHaveLength(1);
		expect(log.areas[0].x).toBeCloseTo(180 / 400, 2);
		expect(log.areas[0].y).toBeCloseTo(90 / 200, 2);
		expect(log.areas[0].w).toBeCloseTo(50 / 400, 2);
		expect(log.areas[0].h).toBeCloseTo(20 / 200, 2);

		await userEvent.keyboard('{Enter}{ArrowRight}{Escape}');
		expect(document.querySelector('[data-testid=ask-rubber]')).toBeNull();
		await userEvent.keyboard('{Enter}');
		expect(log.areas).toHaveLength(1);
	});
});

describe('Draw', () => {
	it('strokes are kept as fractions, a tap is a dot, and the layer takes the touch', async () => {
		const log = fresh();

		let strokes: { x: number; y: number }[][] = [];

		render(AskStageHarness, { log, mode: 'draw' });
		const r = await frame();
		const layer = document.querySelector<HTMLElement>('[data-testid=ask-layer]') as HTMLElement;

		expect(getComputedStyle(layer).touchAction).toBe('none');
		pointer('pointerdown', r.left + 40, r.top + 20);
		pointer('pointermove', r.left + 120, r.top + 60);
		pointer('pointermove', r.left + 200, r.top + 100);
		pointer('pointerup', r.left + 200, r.top + 100);
		pointer('pointerdown', r.left + 300, r.top + 100);
		pointer('pointerup', r.left + 300, r.top + 100);
		await tick();

		strokes = [...document.querySelectorAll('[data-live-stroke]')].map((el) => (el.getAttribute('points') ?? '').split(' ').map((p) => ({ x: Number(p.split(',')[0]), y: Number(p.split(',')[1]) })));
		expect(strokes).toHaveLength(2);
		expect(strokes[0][0].x).toBeCloseTo(0.1, 2);
		expect(strokes[0][strokes[0].length - 1].y).toBeCloseTo(0.5, 2);
		expect(strokes[1]).toHaveLength(2); // a tap: two equal points
	});

	it('stops at 30 strokes and says so', async () => {
		const log = fresh();

		render(AskStageHarness, { log, mode: 'draw' });
		const r = await frame();

		for (let i = 0; i < ASK_PICTURE.MAX_STROKES + 2; i++) {
			pointer('pointerdown', r.left + 10 + i, r.top + 10);
			pointer('pointermove', r.left + 12 + i, r.top + 30);
			pointer('pointerup', r.left + 12 + i, r.top + 30);
		}

		await tick();
		expect(document.querySelectorAll('[data-live-stroke]')).toHaveLength(ASK_PICTURE.MAX_STROKES);
		expect(log.notes.some((n) => /most strokes for one drawing \(30\)/.test(n))).toBe(true);
	});

	it('Enter adds the drawing, Cmd+Z takes back a stroke, Escape leaves the pen', async () => {
		const log = fresh();

		render(AskStageHarness, { log, mode: 'draw' });
		const r = await frame();
		const layer = document.querySelector<HTMLElement>('[data-testid=ask-layer]') as HTMLElement;

		for (const y of [20, 60]) {
			pointer('pointerdown', r.left + 40, r.top + y);
			pointer('pointermove', r.left + 140, r.top + y + 10);
			pointer('pointerup', r.left + 140, r.top + y + 10);
		}

		layer.focus();
		await userEvent.keyboard('{Meta>}z{/Meta}');
		expect(document.querySelectorAll('[data-live-stroke]')).toHaveLength(1);
		await userEvent.keyboard('{Enter}');
		expect(log.added).toBe(1);
		await userEvent.keyboard('{Escape}');
		// Escape leaves the pen (the marks stay, they are added with Add to chat): the pill hears it as an exit
		expect(log.exits).toBe(1);
		expect(document.querySelectorAll('[data-live-stroke]')).toHaveLength(1);
	});
});

describe('Draw with the keyboard (C-353)', () => {
	it('the arrows move a cross, Space puts a point down, Enter finishes the stroke, a second Enter adds the drawing, Escape drops the stroke being made', async () => {
		const log = fresh();

		render(AskStageHarness, { log, mode: 'draw' });
		await frame();
		(document.querySelector('[data-testid=ask-layer]') as HTMLElement).focus();

		// the cross starts in the middle (200, 100); Shift moves 50
		await userEvent.keyboard(' ');
		await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}');
		await userEvent.keyboard(' ');
		await userEvent.keyboard('{ArrowDown}{ArrowDown} ');
		expect(document.querySelectorAll('[data-live-stroke]')).toHaveLength(1);

		const points = document.querySelector('[data-live-stroke]')?.getAttribute('points')?.split(' ').map((p) => p.split(',').map(Number)) ?? [];

		expect(points).toHaveLength(3);
		expect(points[0][0]).toBeCloseTo(0.5, 2);
		expect(points[1][0]).toBeCloseTo(0.625, 2);
		expect(points[2][1]).toBeCloseTo(0.6, 2);

		// Enter finishes the stroke (nothing is added yet), and the next Enter adds the drawing
		await userEvent.keyboard('{Enter}');
		expect(log.added).toBe(0);
		expect(document.querySelectorAll('[data-live-stroke]')).toHaveLength(1);
		await userEvent.keyboard('{Enter}');
		expect(log.added).toBe(1);

		// a stroke being made is dropped by Escape, and the drawing before it stays
		await userEvent.keyboard(' {ArrowRight} ');
		expect(document.querySelectorAll('[data-live-stroke]')).toHaveLength(2);
		await userEvent.keyboard('{Escape}');
		expect(document.querySelectorAll('[data-live-stroke]')).toHaveLength(1);
	});
});

describe('markers', () => {
	const markers = [
		{ box: { h: 0.5, w: 0.25, x: 0.1, y: 0.2 }, id: 'a', n: 1 },
		{ box: { h: 0.4, w: 0.4, x: 0.5, y: 0.4 }, id: 'b', n: 2, strokes: [[{ x: 0.5, y: 0.5 }, { x: 0.8, y: 0.7 }]] }
	];

	it('an area shows its outline and number where its fractions say, a drawing shows its strokes, and the number opens the card', async () => {
		const log = fresh();

		render(AskStageHarness, { log, markers, mode: 'select' });
		const r = await frame();
		const box = document.querySelector<HTMLElement>('[data-mark="a"]')?.getBoundingClientRect();

		expect(box?.left).toBeCloseTo(r.left + 40, 0);
		expect(box?.top).toBeCloseTo(r.top + 40, 0);
		expect(box?.width).toBeCloseTo(100, 0);
		expect(document.querySelector('[data-mark-stroke="b"]')).not.toBeNull();
		expect(document.querySelectorAll('[data-testid=ask-bubble]').length).toBe(2);
		await page.getByRole('button', { name: 'Comment on selected thing 2 of 2' }).click();
		expect(log.opened).toEqual(['b']);
	});

	it('an area is one dashed blue box with a light fill; a drawing is solid strokes plus a dashed box with NO fill (what is sent)', async () => {
		render(AskStageHarness, { log: fresh(), markers, mode: 'select' });
		await frame();
		const area = getComputedStyle(document.querySelector<HTMLElement>('[data-mark="a"]') as HTMLElement);
		const cut = getComputedStyle(document.querySelector<HTMLElement>('[data-mark="b"]') as HTMLElement);

		expect(area.borderTopStyle).toBe('dashed');
		expect(area.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
		expect(cut.borderTopStyle).toBe('dashed');
		expect(cut.backgroundColor).toBe('rgba(0, 0, 0, 0)');
	});

	it('a hot mark is outlined solid and the bubble sits at the right edge of the picture, level with the top of its mark', async () => {
		render(AskStageHarness, { hot: 'a', log: fresh(), markers, mode: 'select' });
		const r = await frame();
		const bubble = document.querySelector<HTMLElement>('[data-bubble-of="a"]')?.getBoundingClientRect();

		expect(getComputedStyle(document.querySelector<HTMLElement>('[data-mark="a"]') as HTMLElement).borderTopStyle).toBe('solid');
		expect(r.right - (bubble?.right ?? 0)).toBeLessThan(8);
		expect(bubble?.top).toBeCloseTo(r.top + 40, 0);
	});

	it('bubbles whose marks start close together are stacked so none covers another', async () => {
		const close = [
			{ box: { h: 0.2, w: 0.2, x: 0.1, y: 0.2 }, id: 'p', n: 1 },
			{ box: { h: 0.2, w: 0.2, x: 0.5, y: 0.21 }, id: 'q', n: 2 }
		];

		render(AskStageHarness, { log: fresh(), markers: close, mode: 'select' });
		await frame();
		const a = document.querySelector<HTMLElement>('[data-bubble-of="p"]')?.getBoundingClientRect();
		const b = document.querySelector<HTMLElement>('[data-bubble-of="q"]')?.getBoundingClientRect();

		expect((b?.top ?? 0) - (a?.bottom ?? 0)).toBeGreaterThanOrEqual(0);
	});

	it('the number is a target of at least 44 pixels (the button and the space around it that takes the press)', async () => {
		render(AskStageHarness, { log: fresh(), markers, mode: 'select' });
		await frame();
		const button = document.querySelector<HTMLElement>('[data-testid=ask-bubble]') as HTMLElement;
		const rect = button.getBoundingClientRect();
		const after = getComputedStyle(button, '::before');

		expect(rect.width).toBeGreaterThanOrEqual(28);
		expect(rect.width + Math.abs(parseFloat(after.left)) * 2).toBeGreaterThanOrEqual(43.5);
	});

	it('while Area or Draw is on, the numbers do not take the pointer', async () => {
		render(AskStageHarness, { log: fresh(), markers, mode: 'area' });
		await frame();

		expect(document.querySelector<HTMLElement>('[data-testid=ask-bubble]')?.className).toContain('invisible');
	});
});


describe('review of #664', () => {
	it('a second finger does not mix into the stroke of the first (pointers are told apart)', async () => {
		render(AskStageHarness, { log: fresh(), mode: 'draw' });
		const r = await frame();

		pointer('pointerdown', r.left + 40, r.top + 20, 1);
		pointer('pointermove', r.left + 100, r.top + 40, 1);
		pointer('pointerdown', r.left + 300, r.top + 150, 2);
		pointer('pointermove', r.left + 320, r.top + 160, 2);
		pointer('pointerup', r.left + 320, r.top + 160, 2);
		pointer('pointermove', r.left + 160, r.top + 60, 1);
		pointer('pointerup', r.left + 160, r.top + 60, 1);
		await tick();

		const strokes = [...document.querySelectorAll('[data-live-stroke]')].map((el) => (el.getAttribute('points') ?? '').split(' ').map((p) => Number(p.split(',')[0])));

		expect(strokes).toHaveLength(1);
		expect(Math.max(...strokes[0])).toBeLessThan(0.5);
	});

	it('the smallest box is a parameter: by default 8 px, and 1% of the picture when asked (a PDF page)', async () => {
		const log = fresh();

		render(AskStageHarness, { log, minBoxFraction: 0.01, minBoxPx: 0, mode: 'area' });
		const r = await frame();

		// 6 x 6 px of a 400 x 200 picture: over 1% either way, under the default 8 px
		pointer('pointerdown', r.left + 50, r.top + 50);
		pointer('pointermove', r.left + 56, r.top + 56);
		pointer('pointerup', r.left + 56, r.top + 56);
		// 3 x 3 px: under 1% of the width (4 px)
		pointer('pointerdown', r.left + 150, r.top + 50);
		pointer('pointermove', r.left + 153, r.top + 153);
		pointer('pointerup', r.left + 153, r.top + 153);

		expect(log.areas).toHaveLength(1);
		expect(log.areas[0].w).toBeCloseTo(6 / 400, 3);
	});

	it('the most strokes and the most points are parameters too', async () => {
		const log = fresh();

		render(AskStageHarness, { log, maxStrokes: 2, maxTotalPoints: 8, mode: 'draw' });
		const r = await frame();

		for (let i = 0; i < 4; i++) {
			pointer('pointerdown', r.left + 10 + i * 30, r.top + 10);

			for (let k = 1; k <= 12; k++) pointer('pointermove', r.left + 10 + i * 30 + k * 2, r.top + 10 + k * 8);

			pointer('pointerup', r.left + 30 + i * 30, r.top + 100);
		}

		await tick();
		const points = [...document.querySelectorAll('[data-live-stroke]')].reduce((n, el) => n + (el.getAttribute('points') ?? '').split(' ').length, 0);

		expect(document.querySelectorAll('[data-live-stroke]')).toHaveLength(2);
		expect(points).toBeLessThanOrEqual(8 + 2);
		expect(log.notes.some((n) => /most strokes for one drawing \(2\)/.test(n))).toBe(true);
	});

	it("a second finger's cancel does not cancel the first finger's stroke", async () => {
		const log = fresh();

		render(AskStageHarness, { log, mode: 'draw' });
		const r = await frame();
		const layer = document.querySelector<HTMLElement>('[data-testid=ask-layer]') as HTMLElement;

		pointer('pointerdown', r.left + 40, r.top + 20, 1);
		pointer('pointermove', r.left + 100, r.top + 40, 1);
		layer.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 2 }));
		pointer('pointermove', r.left + 160, r.top + 60, 1);
		pointer('pointerup', r.left + 160, r.top + 60, 1);
		await tick();

		expect(document.querySelectorAll('[data-live-stroke]')).toHaveLength(1);
		expect((document.querySelector('[data-live-stroke]')?.getAttribute('points') ?? '').split(' ').length).toBeGreaterThanOrEqual(3);
	});

	it('changing the tool in the middle of a drag does not lock the stage: the next drag works', async () => {
		const log = fresh();
		const view = render(AskStageHarness, { log, mode: 'area' });
		const r = await frame();

		pointer('pointerdown', r.left + 50, r.top + 50, 1);
		pointer('pointermove', r.left + 90, r.top + 90, 1);
		await view.rerender({ log, mode: 'draw' });
		await view.rerender({ log, mode: 'area' });
		pointer('pointerdown', r.left + 100, r.top + 40, 3);
		pointer('pointermove', r.left + 200, r.top + 120, 3);
		pointer('pointerup', r.left + 200, r.top + 120, 3);

		expect(log.areas).toHaveLength(1);
	});
});
