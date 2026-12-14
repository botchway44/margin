// The Ask pill (docs/plans/ask-pill.md), in a real browser: the dark floating toolbar, its three small menus (Shapes, ink, width), the shapes drawn and picked on the
// stage (eight handles), Undo and Redo, the bin with its Undo, and "Add to chat" giving ONE card. State is asserted (the ink's marks, the roles and the names), never page text alone.
import '../../src/app.css';
import AskPillHarness from './components/AskPillHarness.svelte';
import { ASK_INK } from '#lib/constants/ask.constants.ts';
import type { Mark } from '#lib/utils/annotate/model.ts';
import { AskInk, type InkTool } from '#lib/utils/ask/ink.svelte.ts';
import { tick } from 'svelte';
import { toast } from 'svelte-sonner';
import { describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const fresh = () => ({ added: 0, addedMarks: 0, notes: [] as string[], tools: [] as InkTool[], whole: 0 });
const q = <T extends Element = HTMLElement>(testid: string) => document.querySelector<T>(`[data-testid="${testid}"]`);
const click = async (testid: string) => {
	const el = q(testid);

	if (!el) throw new Error(`no ${testid}`);

	el.click();
	await tick();
};

async function frame() {
	await tick();

	const el = q('harness');

	if (!el) throw new Error('no harness');

	return el.getBoundingClientRect();
}

function pointer(type: string, x: number, y: number, target: Element | null = q('ask-layer'), pointerId = 1) {
	if (!target) throw new Error('no target');

	target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, isPrimary: true, pointerId, pointerType: 'mouse' }));
}

async function dragOn(r: DOMRect, from: [number, number], to: [number, number], target: Element | null = q('ask-layer')) {
	pointer('pointerdown', r.left + from[0], r.top + from[1], target);
	pointer('pointermove', r.left + (from[0] + to[0]) / 2, r.top + (from[1] + to[1]) / 2, target);
	pointer('pointermove', r.left + to[0], r.top + to[1], target);
	pointer('pointerup', r.left + to[0], r.top + to[1], target);
	await tick();
}

const kinds = (ink: AskInk) => ink.marks.map((m) => m.kind);

describe('the pill', () => {
	it('is one toolbar whose every button has a name for a screen reader and a tip', async () => {
		render(AskPillHarness, { log: fresh() });
		await frame();
		const bar = q('ask-pill');

		expect(bar).not.toBeNull();
		expect(q('ask-pill')?.querySelector('[role=toolbar]')?.getAttribute('aria-label')).toBe('Marking tools');

		const names = [...(q('ask-pill')?.querySelectorAll('button[data-testid]') ?? [])].map((b) => b.getAttribute('aria-label'));

		expect(names).toEqual(['Select element', 'Area', 'Pen', 'Shapes: Rectangle', 'Text note', 'Ink color and line width', 'More', 'Add to chat', 'Done']);

		// the tip is the same words, with a muted second line, and is hidden from a screen reader (the label has it)
		const tip = document.querySelector('[data-tip="ask-tool-select"]');

		expect(tip?.textContent).toContain('Select element');
		expect(tip?.getAttribute('aria-hidden')).toBe('true');
		expect(tip?.querySelector('span')?.textContent).toMatch(/scroll/);
	});

	it('is dark, rounded and small: icon buttons of 36 px on a wide surface', async () => {
		render(AskPillHarness, { log: fresh() });
		await frame();
		const pill = q('ask-pill') as HTMLElement;
		const style = getComputedStyle(pill);

		expect(style.backgroundColor).toBe('rgb(21, 21, 23)');
		expect(parseFloat(style.borderTopLeftRadius)).toBeGreaterThanOrEqual(16);

		const select = (q('ask-tool-select') as HTMLElement).getBoundingClientRect();

		// 36 px with a pointer on a wide window, 44 px under 1024 (the touch rule)
		const side = window.innerWidth >= 1024 ? 36 : 44;

		expect(select.width).toBe(side);
		expect(select.height).toBe(side);
	});

	it('its dark body holds every button, in the sticky dock too', async () => {
		render(AskPillHarness, { log: fresh(), room: 700 });
		await frame();
		const body = (q('ask-pill') as HTMLElement).getBoundingClientRect();

		for (const b of q('ask-pill')?.querySelectorAll('button[data-testid]') ?? []) {
			const r = b.getBoundingClientRect();

			expect(r.top).toBeGreaterThanOrEqual(body.top - 0.5);
			expect(r.bottom).toBeLessThanOrEqual(body.bottom + 0.5);
		}
	});

	it('the tool in use is pressed, and choosing another moves it', async () => {
		const ink = new AskInk();

		render(AskPillHarness, { ink, log: fresh() });
		await frame();
		expect(q('ask-tool-select')?.getAttribute('aria-pressed')).toBe('true');

		await click('ask-tool-draw');
		expect(ink.tool).toBe('draw');
		expect(q('ask-tool-draw')?.getAttribute('aria-pressed')).toBe('true');
		expect(q('ask-tool-select')?.getAttribute('aria-pressed')).toBe('false');

		await click('ask-tool-text');
		expect(ink.tool).toBe('text');
	});

	it('a text surface that has no still yet offers only Select and Area', async () => {
		render(AskPillHarness, { draw: false, log: fresh(), withWhole: false });
		await frame();

		const names = [...(q('ask-pill')?.querySelectorAll('button[data-testid]') ?? [])].map((b) => b.getAttribute('aria-label'));

		expect(names).toEqual(['Select element', 'Area']);
	});

	it('is ONE row at every width the surface gives it, fully inside it, and spends the room in steps', async () => {
		for (const room of [300, 340, 360, 440, 520, 640, 900]) {
			const view = render(AskPillHarness, { log: fresh(), room });
			await frame();
			const box = (q('room') as HTMLElement).getBoundingClientRect();
			const pill = (q('ask-pill') as HTMLElement).getBoundingClientRect();
			const buttons = [...(q('ask-pill')?.querySelectorAll('button[data-testid]') ?? [])].map((b) => b.getBoundingClientRect());

			expect(pill.left, `room ${room}`).toBeGreaterThanOrEqual(box.left - 0.5);
			expect(pill.right, `room ${room}`).toBeLessThanOrEqual(box.right + 0.5);
			expect(Math.max(...buttons.map((b) => b.top)) - Math.min(...buttons.map((b) => b.top)), `room ${room} is one row`).toBeLessThanOrEqual(2);
			expect(Math.max(...buttons.map((b) => b.bottom)), `room ${room}`).toBeLessThanOrEqual(pill.bottom + 0.5);
			view.unmount();
		}
	});

	it('a wide surface shows Style and Add to chat in words; a narrow one folds Style into More and Add to chat into an icon; the narrowest also folds Area and Text', async () => {
		const tiers = [] as string[];

		for (const room of [900, 330, 280]) {
			const view = render(AskPillHarness, { log: fresh(), room });
			await frame();
			tiers.push(q('ask-pill')?.getAttribute('data-tier') ?? '');
			view.unmount();
		}

		expect(tiers[0]).toBe('full');
		// the rule is measured: smaller rooms never give a bigger step
		expect(['full', 'small', 'tiny'].indexOf(tiers[1])).toBeGreaterThanOrEqual(['full', 'small', 'tiny'].indexOf(tiers[0]));
		expect(['full', 'small', 'tiny'].indexOf(tiers[2])).toBeGreaterThanOrEqual(['full', 'small', 'tiny'].indexOf(tiers[1]));

		const view = render(AskPillHarness, { log: fresh(), room: 280 });

		await frame();
		expect(q('ask-pill')?.getAttribute('data-tier')).toBe('tiny');
		expect(q('ask-style')).toBeNull();
		expect(q('ask-tool-area')).toBeNull();
		expect(q('ask-draw-add')?.textContent?.trim() ?? '').toBe('');
		expect(q('ask-draw-add')?.getAttribute('aria-label') ?? q('ask-picture-whole')?.getAttribute('aria-label')).toBe('Add to chat');
		await click('ask-more');
		expect(q('ask-tool-area')).not.toBeNull();
		expect(q('ask-tool-text')).not.toBeNull();
		expect(q('ask-more-menu')?.querySelectorAll('[data-testid^=ask-ink-]').length).toBe(ASK_INK.palette.length);
		expect(q('ask-width-3')).not.toBeNull();
		view.unmount();
	});

	it('the step follows the surface when it widens again (it is measured from the dock, not from the pill)', async () => {
		const view = render(AskPillHarness, { log: fresh(), room: 280 });

		await frame();
		expect(q('ask-pill')?.getAttribute('data-tier')).toBe('tiny');
		(q('room') as HTMLElement).style.width = '900px';
		await new Promise((r) => setTimeout(r, 120));
		await tick();
		expect(q('ask-pill')?.getAttribute('data-tier')).toBe('full');
		view.unmount();
	});
});

describe('marks that are dropped are never dropped silently', () => {
	it('discard() says how many were dropped, offers no Undo, and leaves nothing to bring back', () => {
		const spy = vi.spyOn(toast, 'info');
		const ink = new AskInk();

		ink.add({ at: { x: 0.2, y: 0.2 }, id: 'a', kind: 'step', n: 1, note: '', page: 1 });
		ink.add({ at: { x: 0.4, y: 0.4 }, id: 'b', kind: 'step', n: 2, note: '', page: 1 });
		expect(ink.discard()).toBe(2);
		expect(String(spy.mock.calls[0][0])).toMatch(/2 marks that were not added to the chat were dropped/);
		expect((spy.mock.calls[0][1] as { action?: unknown } | undefined)?.action).toBeUndefined();
		expect(ink.has).toBe(false);
		expect(ink.canUndo).toBe(false);
		// nothing to drop, nothing said
		spy.mockClear();
		expect(ink.discard()).toBe(0);
		expect(spy).not.toHaveBeenCalled();
		spy.mockRestore();
	});
});

describe('the toolbar can be reached with Tab', () => {
	it('exactly one bar button is a tab stop, in every step, whichever tool is in hand (Area or Text chosen from More too)', async () => {
		for (const [room, pickFrom] of [[900, null], [330, null], [280, 'ask-tool-area'], [280, 'ask-tool-text']] as const) {
			const ink = new AskInk();
			const view = render(AskPillHarness, { ink, log: fresh(), room });

			await frame();

			if (pickFrom) {
				await click('ask-more');
				await click(pickFrom);
			}

			const stops = [...(q('ask-pill')?.querySelectorAll('button[data-testid]') ?? [])].filter((b) => !b.closest('[data-testid$="-menu"]') && (b as HTMLButtonElement).tabIndex === 0);

			expect(stops.length, `room ${room} ${pickFrom ?? ''}: ${stops.map((b) => b.getAttribute('data-testid')).join()}`).toBe(1);

			if (pickFrom) expect(stops[0].getAttribute('data-testid'), 'the tool is in More, so More is the stop').toBe('ask-more');

			view.unmount();
		}
	});

	it('in the tiny step the tools inside More say which one is in hand', async () => {
		const ink = new AskInk();

		render(AskPillHarness, { ink, log: fresh(), room: 280 });
		await frame();
		await click('ask-more');
		await click('ask-tool-text');
		await click('ask-more');
		expect(q('ask-tool-text')?.getAttribute('aria-checked')).toBe('true');
		expect(q('ask-tool-area')?.getAttribute('aria-checked')).toBe('false');
	});
});

describe('the menus', () => {
	it('Shapes opens ONE small menu above the pill with Line, Arrow, Rectangle, Ellipse and Step; the current one is checked', async () => {
		const log = fresh();
		const ink = new AskInk();

		render(AskPillHarness, { ink, log });
		await frame();
		await click('ask-tool-shape');

		const menu = q('ask-shape-menu') as HTMLElement;

		expect(menu.getAttribute('role')).toBe('menu');
		expect([...menu.querySelectorAll('[role=menuitemradio]')].map((b) => b.textContent?.trim())).toEqual(['Line', 'Arrow', 'Rectangle', 'Ellipse', 'Step']);
		// it is above the button
		expect(menu.getBoundingClientRect().bottom).toBeLessThanOrEqual((q('ask-tool-shape') as HTMLElement).getBoundingClientRect().top);

		await click('ask-shape-ellipse');
		expect(q('ask-shape-menu')).toBeNull();
		expect(ink.tool).toBe('ellipse');
		expect(ink.shape).toBe('ellipse');
		expect(q('ask-tool-shape')?.getAttribute('aria-label')).toBe('Shapes: Ellipse');
		expect(q('ask-tool-shape')?.hasAttribute('data-active')).toBe(true);
	});

	it('opening one menu closes another; Escape closes the menu first and then leaves the tool', async () => {
		const ink = new AskInk();

		render(AskPillHarness, { ink, log: fresh() });
		await frame();
		await click('ask-tool-draw');
		await click('ask-tool-shape');
		expect(q('ask-shape-menu')).not.toBeNull();
		await click('ask-style');
		expect(q('ask-shape-menu')).toBeNull();
		expect(q('ask-style-menu')).not.toBeNull();

		(q('ask-pill')?.querySelector('[role=toolbar]') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
		await tick();
		expect(q('ask-style-menu')).toBeNull();
		expect(ink.tool).toBe('draw');

		(q('ask-pill')?.querySelector('[role=toolbar]') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
		await tick();
		expect(ink.tool).toBe('select');
	});

	it('the Style menu has six colours and three widths; picking sets it and closes the menu; the default ink is terracotta', async () => {
		const ink = new AskInk();

		render(AskPillHarness, { ink, log: fresh() });
		await frame();
		expect(ink.colour).toBe(ASK_INK.palette[0]);
		expect(getComputedStyle(q('ask-ink-swatch') as HTMLElement).backgroundColor).toBe('rgb(212, 102, 58)');
		await click('ask-style');
		expect(q('ask-style-menu')?.querySelectorAll('[data-testid^=ask-ink-][role=menuitemradio]').length).toBe(6);
		expect([...(q('ask-style-menu')?.querySelectorAll('[data-testid^=ask-width-]') ?? [])].map((b) => b.textContent?.trim())).toEqual(['Thin', 'Medium', 'Thick']);
		await click('ask-ink-2');
		expect(ink.colour).toBe(ASK_INK.palette[2]);
		expect(q('ask-style-menu')).toBeNull();
		await click('ask-style');
		await click('ask-width-3');
		expect(ink.thick).toBe(3);
		expect(q('ask-style-menu')).toBeNull();
	});

	it('a menu is reachable from the keyboard: focus moves into it, the arrows walk it, Escape gives the focus back to its button', async () => {
		const ink = new AskInk();

		ink.add({ at: { x: 0.5, y: 0.5 }, id: 'm1', kind: 'step', n: 1, note: '', page: 1 });
		render(AskPillHarness, { ink, log: fresh() });
		await frame();
		await click('ask-more');
		await new Promise((r) => setTimeout(r, 30));

		const menu = q('ask-more-menu') as HTMLElement;

		expect(menu.contains(document.activeElement), 'focus is inside the menu').toBe(true);

		const toolbar = q('ask-pill')?.querySelector('[role=toolbar]') as HTMLElement;
		const first = document.activeElement;
		const press = (key: string) => (document.activeElement ?? toolbar).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));

		press('ArrowDown');
		expect(document.activeElement).not.toBe(first);
		expect(menu.contains(document.activeElement)).toBe(true);
		press('Escape');
		await tick();
		expect(q('ask-more-menu')).toBeNull();
		expect(document.activeElement).toBe(q('ask-more'));
	});
});

describe('drawing the shapes', () => {
	it('a Rectangle drag makes one box mark in the ink and width in hand, picked with eight handles', async () => {
		const ink = new AskInk();

		render(AskPillHarness, { ink, log: fresh() });
		const r = await frame();

		ink.restyle({ colour: ASK_INK.palette[1], thick: 3 });
		await click('ask-tool-shape');
		await click('ask-shape-box');
		await dragOn(r, [80, 40], [240, 140]);

		expect(kinds(ink)).toEqual(['box']);
		const m = ink.marks[0] as Mark & { a: { x: number; y: number }; b: { x: number; y: number } };

		expect(m.colour).toBe(ASK_INK.palette[1]);
		expect(m.thick).toBe(3);
		expect(m.a.x).toBeCloseTo(0.2, 2);
		expect(m.b.y).toBeCloseTo(0.7, 2);
		expect(document.querySelectorAll('[data-testid=ask-handle]')).toHaveLength(8);
		expect(document.querySelectorAll('[data-testid=ask-handle]')[0].getAttribute('data-handle')).toBe('nw');
		expect(q('ask-selection')?.getAttribute('data-selected')).toBe(m.id);
		// drawn in the ink: the rectangle in the stage's SVG
		expect(document.querySelector('[data-testid=ask-shapes] rect[stroke="#3b6fd8"]')).not.toBeNull();
	});

	it('Line, Arrow and Ellipse each make their own mark; a click, or a drag under 8 pixels, makes nothing', async () => {
		const ink = new AskInk();

		render(AskPillHarness, { ink, log: fresh() });
		const r = await frame();

		for (const [shape, kind] of [['line', 'line'], ['arrow', 'arrow'], ['ellipse', 'ellipse']] as const) {
			await click('ask-tool-shape');
			await click(`ask-shape-${shape}`);
			await dragOn(r, [40, 40], [200, 120]);
			expect(ink.marks.at(-1)?.kind).toBe(kind);
		}

		await dragOn(r, [100, 100], [103, 102]);
		expect(ink.marks).toHaveLength(3);
		expect(document.querySelector('[data-testid=ask-shapes] ellipse')).not.toBeNull();
	});

	it('Step puts 1, 2, 3 where it is clicked, each a circled number; Text opens a field and keeps its words', async () => {
		const ink = new AskInk();

		render(AskPillHarness, { ink, log: fresh() });
		const r = await frame();

		await click('ask-tool-shape');
		await click('ask-shape-step');

		for (const x of [60, 160, 260]) {
			pointer('pointerdown', r.left + x, r.top + 60);
			pointer('pointerup', r.left + x, r.top + 60);
		}

		await tick();
		expect(ink.marks.map((m) => (m.kind === 'step' ? m.n : 0))).toEqual([1, 2, 3]);
		expect([...document.querySelectorAll('[data-testid=ask-shapes] text')].map((t) => t.textContent)).toEqual(['1', '2', '3']);

		await click('ask-tool-text');
		pointer('pointerdown', r.left + 100, r.top + 150);
		pointer('pointerup', r.left + 100, r.top + 150);
		await tick();
		const field = q<HTMLInputElement>('ask-text-input');

		expect(field).not.toBeNull();
		field!.value = 'door here';
		field!.dispatchEvent(new Event('input', { bubbles: true }));
		await tick();
		field!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
		await tick();
		expect(q('ask-text-input')).toBeNull();
		expect(ink.marks.at(-1)).toMatchObject({ kind: 'text', note: 'door here' });
	});

	it('stops at 30 marks and says so', async () => {
		const ink = new AskInk();
		const log = fresh();

		render(AskPillHarness, { ink, log });
		const r = await frame();

		await click('ask-tool-shape');
		await click('ask-shape-step');

		for (let i = 0; i < 32; i++) {
			pointer('pointerdown', r.left + 10 + i * 5, r.top + 20);
			pointer('pointerup', r.left + 10 + i * 5, r.top + 20);
		}

		await tick();
		expect(ink.marks).toHaveLength(30);
		expect(log.notes.some((n) => /most marks for one drawing \(30\)/.test(n))).toBe(true);
	});
});

describe('picking, moving, resizing, taking back', () => {
	async function boxOnStage() {
		const ink = new AskInk();

		render(AskPillHarness, { ink, log: fresh() });
		const r = await frame();

		await click('ask-tool-shape');
		await click('ask-shape-box');
		await dragOn(r, [80, 40], [240, 140]);
		await click('ask-tool-select');

		return { ink, r };
	}

	it('with Select the shape is picked and moved by dragging it; the rest of the picture takes no event', async () => {
		const { ink, r } = await boxOnStage();

		expect(q('ask-layer')).toBeNull();
		ink.selected = null;
		await tick();
		const hit = document.querySelector('[data-testid=ask-hits] [data-hit]');

		expect(hit).not.toBeNull();
		pointer('pointerdown', r.left + 80, r.top + 90, hit);
		expect(ink.selected).toBe(ink.marks[0].id);
		pointer('pointermove', r.left + 120, r.top + 100, hit);
		pointer('pointerup', r.left + 120, r.top + 100, hit);
		await tick();

		const m = ink.marks[0] as Mark & { a: { x: number }; b: { x: number } };

		expect(m.a.x).toBeCloseTo(0.3, 2);
		expect(m.b.x).toBeCloseTo(0.7, 2);
		// one drag is one step of the history
		ink.undo();
		expect((ink.marks[0] as Mark & { a: { x: number } }).a.x).toBeCloseTo(0.2, 2);
	});

	it('a handle resizes: the east handle pulls the right edge', async () => {
		const { ink, r } = await boxOnStage();

		ink.selected = ink.marks[0].id;
		await tick();
		const east = document.querySelector('[data-handle=e]');

		pointer('pointerdown', r.left + 240, r.top + 90, east);
		pointer('pointermove', r.left + 300, r.top + 90, east);
		pointer('pointerup', r.left + 300, r.top + 90, east);
		await tick();
		const m = ink.marks[0] as Mark & { a: { x: number }; b: { x: number } };

		expect(m.a.x).toBeCloseTo(0.2, 2);
		expect(m.b.x).toBeCloseTo(0.75, 2);
	});

	it('Undo and Redo walk the history and Redo is off when there is nothing to redo', async () => {
		const { ink } = await boxOnStage();

		await click('ask-more');
		expect(q<HTMLButtonElement>('ask-redo')?.disabled).toBe(true);
		expect(q<HTMLButtonElement>('ask-undo')?.disabled).toBe(false);
		await click('ask-undo');
		expect(ink.marks).toHaveLength(0);
		expect(q<HTMLButtonElement>('ask-redo')?.disabled).toBe(false);
		await click('ask-redo');
		expect(ink.marks).toHaveLength(1);
		expect(q<HTMLButtonElement>('ask-redo')?.disabled).toBe(true);
	});

	it('the bin takes the picked mark (or all of them) and one Undo brings it back', async () => {
		const { ink } = await boxOnStage();

		ink.selected = ink.marks[0].id;
		await click('ask-more');
		await click('ask-bin');
		expect(ink.marks).toHaveLength(0);
		await click('ask-more');
		expect(q<HTMLButtonElement>('ask-bin')?.disabled).toBe(true);
		ink.undo();
		expect(ink.marks).toHaveLength(1);
	});
});

describe('Add to chat', () => {
	it('with marks it adds them as ONE card (one call, all the marks); with none it asks about the whole picture', async () => {
		const ink = new AskInk();
		const log = fresh();

		render(AskPillHarness, { ink, log });
		const r = await frame();

		await click('ask-tool-text');
		expect(q('ask-picture-whole')).not.toBeNull();
		await click('ask-picture-whole');
		expect(log.whole).toBe(1);
		expect(log.added).toBe(0);

		await click('ask-tool-shape');
		await click('ask-shape-arrow');
		await dragOn(r, [40, 40], [200, 120]);
		await click('ask-tool-draw');
		await dragOn(r, [60, 150], [220, 170]);
		expect(kinds(ink)).toEqual(['arrow', 'pen']);

		expect(q('ask-picture-whole')).toBeNull();
		await click('ask-draw-add');
		expect(log.added).toBe(1);
		expect(log.addedMarks).toBe(2);
		expect(log.whole).toBe(1);
	});

	it('Done goes back to Select and drops the marks that were not added; Undo brings them back', async () => {
		const ink = new AskInk();

		render(AskPillHarness, { ink, log: fresh() });
		const r = await frame();

		await click('ask-tool-draw');
		await dragOn(r, [60, 150], [220, 170]);
		await click('ask-done');
		expect(ink.tool).toBe('select');
		expect(ink.marks).toHaveLength(0);
		expect(ink.canUndo).toBe(true);
		ink.undo();
		expect(ink.marks).toHaveLength(1);
	});

	it('a double press on Add to chat makes ONE card (the button is off while the add runs)', async () => {
		const ink = new AskInk();
		const log = fresh();

		render(AskPillHarness, { ink, log, slow: true });
		const r = await frame();

		await click('ask-tool-draw');
		await dragOn(r, [60, 150], [220, 170]);

		const add = q<HTMLButtonElement>('ask-draw-add') as HTMLButtonElement;

		add.click();
		add.click();
		await tick();
		expect(add.disabled).toBe(true);
		add.click();
		await new Promise((done) => setTimeout(done, 200));
		expect(log.added).toBe(1);
	});

	it('in Select a mark can be reached and removed from the keyboard', async () => {
		const ink = new AskInk();

		render(AskPillHarness, { ink, log: fresh() });
		const r = await frame();

		await click('ask-tool-shape');
		await click('ask-shape-box');
		await dragOn(r, [80, 40], [240, 140]);
		await click('ask-tool-select');

		const hit = document.querySelector<SVGElement>('[data-testid=ask-hits] [data-hit]') as SVGElement;

		expect(hit.getAttribute('role')).toBe('button');
		expect(hit.getAttribute('tabindex')).toBe('0');
		expect(hit.getAttribute('aria-label')).toMatch(/Rectangle/);
		hit.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Delete' }));
		await tick();
		expect(ink.marks).toHaveLength(0);
	});
});
