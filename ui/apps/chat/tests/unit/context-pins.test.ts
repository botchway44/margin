import { createContextPins, pinLabel, type ContextPinsDeps } from '#lib/utils/context-pins.ts';
import type { PinRecord, PinsPage } from '#lib/services/pins-page.service.ts';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** C-205: the Pins row of the Context tab expands in place (list, edit, remove with Undo). */
const rec = (more: Partial<PinRecord> = {}): PinRecord => ({
	edited: false, from: 'you', id: 'p1', kind: 'hand', legacy: false, msg: null, quote: null, status: 'active', t: 1, text: 'The budget is 48,500 cedis.', tool: null, ...more
});

function fake(initial: PinRecord[]) {
	let pins = initial;
	const calls: string[] = [];
	const page = (): PinsPage => ({ counts: { active: pins.length, max: 30, older: 0 }, ladder: { kept: {}, project: false }, older: [], pins });
	let editError: Error | null = null;
	const deps: ContextPinsDeps = {
		edit: async (_c, id, text) => { calls.push(`edit ${id}`); if (editError) throw editError; pins = pins.map((p) => (p.id === id ? { ...p, text, edited: true } : p)); },
		read: async () => page(),
		remove: async (_c, id) => { calls.push(`remove ${id}`); pins = pins.filter((p) => p.id !== id); },
		undo: async (_c, id) => { calls.push(`undo ${id}`); pins = [...pins, rec({ id })]; }
	};
	return { calls, deps, failEdit: (e: Error) => (editError = e) };
}

describe('pinLabel: words plus a shape, never a colour', () => {
	it('names where each pin came from', () => {
		expect(pinLabel(rec())).toEqual({ shape: 'hand', words: 'You pinned' });
		expect(pinLabel(rec({ kind: 'auto', from: 'you' }))).toEqual({ shape: 'auto', words: 'Noted from what you said' });
		expect(pinLabel(rec({ kind: 'auto', from: 'tool' })).words).toBe('Seen in a tool result');
		expect(pinLabel(rec({ kind: 'auto', from: 'web' })).words).toBe('Seen on a web page');
	});
});

describe('the pins list controller', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('loads the active pins and the count', async () => {
		const f = fake([rec(), rec({ id: 'p2' })]);
		const c = createContextPins('c1', f.deps);
		await c.load();
		expect(c.state.pins.map((p) => p.id)).toEqual(['p1', 'p2']);
		expect(c.state.counts).toEqual({ active: 2, max: 30, older: 0 });
	});

	it('edits in place: Save writes through the store service, marks it edited, closes the editor', async () => {
		const f = fake([rec()]);
		const c = createContextPins('c1', f.deps);
		await c.load();
		c.startEdit('p1');
		expect(c.state.editing).toEqual({ draft: 'The budget is 48,500 cedis.', id: 'p1' });
		c.setDraft('The budget is 50,000 cedis.');
		await c.save();
		expect(f.calls).toEqual(['edit p1']);
		expect(c.state.editing).toBeNull();
		expect(c.state.pins[0].edited).toBe(true);
		expect(c.state.pins[0].text).toBe('The budget is 50,000 cedis.');
	});

	it('refuses empty and too-long text without calling the store, and cancel leaves the pin alone', async () => {
		const f = fake([rec()]);
		const c = createContextPins('c1', f.deps);
		await c.load();
		c.startEdit('p1');
		c.setDraft('   ');
		await c.save();
		expect(c.state.message).not.toBe('');
		c.setDraft('x'.repeat(501));
		await c.save();
		expect(f.calls).toEqual([]);
		c.cancel();
		expect(c.state.editing).toBeNull();
		expect(c.state.pins[0].text).toBe('The budget is 48,500 cedis.');
	});

	it('shows the store\'s own words when it refuses an edit and keeps the editor open', async () => {
		const f = fake([rec()]);
		f.failEdit(new Error('Another pin already says that.'));
		const c = createContextPins('c1', f.deps);
		await c.load();
		c.startEdit('p1');
		c.setDraft('same');
		await c.save();
		expect(c.state.message).toContain('Another pin already says that.');
		expect(c.state.editing?.id).toBe('p1');
	});

	it('remove is immediate and offers Undo, which restores it; the offer ends after 10 seconds', async () => {
		const f = fake([rec(), rec({ id: 'p2' })]);
		const c = createContextPins('c1', f.deps);
		await c.load();
		await c.remove('p1');
		expect(c.state.counts.active).toBe(1);
		expect(c.state.undo?.id).toBe('p1');
		await c.undo();
		expect(c.state.counts.active).toBe(2);
		expect(c.state.undo).toBeNull();
		await c.remove('p2');
		expect(c.state.undo?.id).toBe('p2');
		vi.advanceTimersByTime(10_001);
		expect(c.state.undo).toBeNull();
	});

	it('the next action replaces the Undo offer', async () => {
		const f = fake([rec(), rec({ id: 'p2' })]);
		const c = createContextPins('c1', f.deps);
		await c.load();
		await c.remove('p1');
		c.startEdit('p2');
		expect(c.state.undo).toBeNull();
	});

	it('tells subscribers on every change', async () => {
		const f = fake([rec()]);
		const c = createContextPins('c1', f.deps);
		const seen = vi.fn();
		c.subscribe(seen);
		await c.load();
		expect(seen).toHaveBeenCalled();
	});
});

describe('the Context view wiring', () => {
	const read = (p: string) => readFileSync(new URL(`../../src/lib/${p}`, import.meta.url), 'utf8');

	it('the Pins row expands in place, uses the store services the Memory page uses, links to the Memory page and has no amber', () => {
		const list = read('components/app/context/ContextPins.svelte');
		expect(list).toContain('expanded={open}');
		expect(read('components/app/context/ContextRow.svelte')).toContain('aria-expanded={expanded}');
		expect(read('components/app/context/ContextLine.svelte')).toContain('aria-expanded={expanded}');
		expect(list).toContain('Open all pins');
		expect(list).toContain('No pins yet. Select words in a message and press Pin.');
		expect(list).not.toMatch(/warning|amber/i);
		const util = read('utils/context-pins.ts');
		expect(util).toContain("from '#lib/services/pins.service.ts'");
		expect(read('components/app/context/ContextView.svelte')).toContain('ContextPins');
	});
});
