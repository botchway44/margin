import { executeBrowserTool } from '#lib/services/browser.service.ts';
import { BROWSER_TOOLS, toRequest } from '#lib/utils/browser-tool.ts';
import { DividerFreeze, FREEZE_WAIT_MS, type FreezeShot, KEEP_MS, readFreezeShot, REFRESH_MS } from '#lib/utils/divider-freeze.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SHOT: FreezeShot = { height: 600, url: 'data:image/jpeg;base64,AAAA', width: 700 };

/** a state machine with spies, and a way to settle the picture and the placing by hand */
function setup(capture: () => Promise<FreezeShot | null> = async () => SHOT) {
	const log: string[] = [];
	const shown: (FreezeShot | null)[] = [];

	let placed: () => void = () => {};

	const bringBack = vi.fn(() => new Promise<void>((resolve) => { placed = () => { log.push('placed'); resolve(); }; }));
	const cap = vi.fn(async () => { log.push('capture');

 return capture(); });
	const key = { value: 'tab 1|https://a.example/' };
	const machine = new DividerFreeze({
		bringBack: () => { log.push('bringBack');

 return bringBack(); },
		capture: cap,
		key: () => key.value,
		show: (s) => { log.push(s ? 'show' : 'hide'); shown.push(s); },
		stepAside: () => log.push('stepAside')
	});

	return { bringBack, cap, key, log, machine, placed: () => placed(), shown };
}

describe('the divider freeze: what the person sees while dragging', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('a press without a move asks for nothing and steps nothing aside', () => {
		const t = setup();

		t.machine.down();
		t.machine.move(0);
		t.machine.move(3); // the slop is "more than 3"
		void t.machine.up();
		expect(t.cap).not.toHaveBeenCalled();
		expect(t.log).toEqual([]);
		expect(t.machine.state).toBe('idle');
	});

	it('with a picture in hand (taken while hovering) it is shown and the page steps aside in the SAME tick, with no capture at all', async () => {
		const t = setup();

		t.machine.hover();
		await vi.advanceTimersByTimeAsync(0);
		t.log.length = 0;
		t.machine.down();
		t.machine.move(4); // synchronous: nothing is awaited between the picture and the step aside
		expect(t.log).toEqual(['show', 'stepAside']);
		expect(t.shown.at(-1)).toEqual(SHOT);
		expect(t.cap).toHaveBeenCalledTimes(1); // the one from hovering
		expect(t.machine.state).toBe('aside');
	});

	it('with no picture in hand the page steps aside AT ONCE, never waits for the capture, and the picture is shown when it arrives', async () => {
		let answer: (s: FreezeShot) => void = () => {};

		const t = setup(() => new Promise<FreezeShot | null>((resolve) => { answer = resolve; }));

		t.machine.down();
		t.machine.move(10);
		expect(t.log).toEqual(['capture', 'hide', 'stepAside']); // the request goes out first, then the page steps aside; no await between
		expect(t.machine.state).toBe('aside');
		answer(SHOT);
		await vi.advanceTimersByTimeAsync(0);
		expect(t.log.slice(-1)).toEqual(['show']);
	});

	it('a late picture is not shown after the person let go', async () => {
		let answer: (s: FreezeShot) => void = () => {};

		const t = setup(() => new Promise<FreezeShot | null>((resolve) => { answer = resolve; }));

		t.machine.down();
		t.machine.move(10);

		const up = t.machine.up();

		t.placed();
		await up;
		answer(SHOT);
		await vi.advanceTimersByTimeAsync(0);
		expect(t.log).not.toContain('show');
	});

	it('hovering again keeps one picture and takes a new one at most about once a second', async () => {
		const t = setup();

		t.machine.hover();
		await vi.advanceTimersByTimeAsync(0);
		t.machine.hover();
		t.machine.hover();
		expect(t.cap).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(REFRESH_MS + 10);
		t.machine.hover();
		await vi.advanceTimersByTimeAsync(0);
		expect(t.cap).toHaveBeenCalledTimes(2);
	});

	it('a picture in hand is dropped when the page changed (another address or tab), and a drag then steps aside with none', async () => {
		const t = setup();

		t.machine.hover();
		await vi.advanceTimersByTimeAsync(0);
		t.key.value = 'tab 2|https://other.example/';
		t.machine.pageChanged(t.key.value);
		t.log.length = 0;
		t.machine.down();
		t.machine.move(10);
		expect(t.log[0]).toBe('capture'); // nothing in hand: asked afresh
		expect(t.log).toContain('hide');
	});

	it('a picture in hand whose page changed without pageChanged being told is still not used', async () => {
		const t = setup();

		t.machine.hover();
		await vi.advanceTimersByTimeAsync(0);
		t.key.value = 'tab 1|https://other.example/';
		t.log.length = 0;
		t.machine.down();
		t.machine.move(10);
		expect(t.shown).not.toContain(SHOT);
		expect(t.log[0]).toBe('capture');
	});

	it('leaving the divider drops the picture in hand after a moment, not at once', async () => {
		const t = setup();

		t.machine.hover();
		await vi.advanceTimersByTimeAsync(0);
		t.machine.leave();
		await vi.advanceTimersByTimeAsync(KEEP_MS - 100);
		t.machine.down();
		t.machine.move(10);
		expect(t.log.filter((l) => l === 'show')).toHaveLength(1); // still in hand

		const u = setup();

		u.machine.hover();
		await vi.advanceTimersByTimeAsync(0);
		u.machine.leave();
		await vi.advanceTimersByTimeAsync(KEEP_MS + 100);
		u.log.length = 0;
		u.machine.down();
		u.machine.move(10);
		expect(u.log[0]).toBe('capture');
	});

	it('hovering again before the drop cancels it', async () => {
		const t = setup();

		t.machine.hover();
		await vi.advanceTimersByTimeAsync(0);
		t.machine.leave();
		await vi.advanceTimersByTimeAsync(KEEP_MS - 100);
		t.machine.hover();
		await vi.advanceTimersByTimeAsync(KEEP_MS);
		t.log.length = 0;
		t.machine.down();
		t.machine.move(10);
		expect(t.log).toEqual(['show', 'stepAside']);
	});

	it('on release the picture goes only AFTER the page is placed', async () => {
		const t = setup();

		t.machine.hover();
		await vi.advanceTimersByTimeAsync(0);
		t.machine.down();
		t.machine.move(10);
		const up = t.machine.up();

		expect(t.log.at(-1)).toBe('bringBack');
		expect(t.shown.at(-1)).toEqual(SHOT); // still showing while the page is being placed
		t.placed();
		await up;
		expect(t.log.slice(-3)).toEqual(['bringBack', 'placed', 'hide']);
		expect(t.machine.state).toBe('idle');
	});

	it('a refused, failed or slow picture leaves the page aside with no picture (today\'s blank area)', async () => {
		for (const capture of [async () => null, async () => { throw new Error('boom'); }, () => new Promise<FreezeShot | null>(() => {})]) {
			const t = setup(capture);

			t.machine.down();
			t.machine.move(10);
			await vi.advanceTimersByTimeAsync(FREEZE_WAIT_MS + 1);
			expect(t.log).toEqual(['capture', 'hide', 'stepAside']);
			expect(t.machine.state).toBe('aside');
		}
	});

	it('the page changing under the picture on screen drops it and keeps the page aside', () => {
		const t = setup();

		t.machine.hover();
		t.machine.down();

		return vi.advanceTimersByTimeAsync(0).then(() => {
			t.machine.move(10);
			t.key.value = 'tab 3|https://x/';
			t.machine.pageChanged(t.key.value);
			expect(t.log.slice(-1)).toEqual(['hide']);
			expect(t.machine.state).toBe('aside');
		});
	});

	it('the panel closing clears the picture in hand and on screen, and a late answer does nothing', async () => {
		let answer: (s: FreezeShot) => void = () => {};

		const t = setup(() => new Promise<FreezeShot | null>((resolve) => { answer = resolve; }));

		t.machine.down();
		t.machine.move(10);
		t.machine.destroy();
		answer(SHOT);
		await vi.advanceTimersByTimeAsync(0);
		expect(t.log).toEqual(['capture', 'hide', 'stepAside', 'hide']);
		expect(t.machine.state).toBe('idle');
	});

	it('a second drag right after the first starts clean', async () => {
		const t = setup();

		t.machine.hover();
		await vi.advanceTimersByTimeAsync(0);
		t.machine.down();
		t.machine.move(10);
		const up = t.machine.up();

		t.placed();
		await up;
		t.log.length = 0;
		t.machine.down();
		t.machine.move(10);
		expect(t.log[0]).toBe('capture'); // the first picture was used up and is of a page of another size
	});
});

describe('reading the desktop app answer', () => {
	it('takes a picture with a size', () => {
		expect(readFreezeShot({ height: 5, ok: true, url: 'data:image/jpeg;base64,AA', width: 7 })).toEqual({ height: 5, url: 'data:image/jpeg;base64,AA', width: 7 });
	});

	it('refuses everything else', () => {
		expect(readFreezeShot({ ok: false })).toBeNull();
		expect(readFreezeShot({ height: 5, ok: true, url: 'https://x/y.png', width: 7 })).toBeNull();
		expect(readFreezeShot({ height: 0, ok: true, url: 'data:image/png;base64,AA', width: 7 })).toBeNull();
		expect(readFreezeShot({ ok: true, url: 'data:image/png;base64,AA' })).toBeNull();
	});
});

describe('the agent cannot take the picture (C-384)', () => {
	it('no browser tool turns into a freezeFrame request, whatever its arguments say', () => {
		for (const tool of BROWSER_TOOLS) {
			for (const args of [{}, { action: 'freezeFrame', tab: 'app-1', url: 'example.com' }, { ref: 1, tab: 'app-1', text: 'x', url: 'example.com' }]) {
				const built = toRequest(tool, args);

				if ('request' in built) expect(JSON.stringify(built.request)).not.toContain('freezeFrame');
			}
		}
	});

	it('the tool runner only ever asks the desktop app for the action its tool names', async () => {
		const run = vi.fn(async (_action: string, _args?: Record<string, unknown>) => ({ ok: true }));

		vi.stubGlobal('window', { desktop: { browser: { run } } });
		await executeBrowserTool('browser_click', { action: 'freezeFrame', ref: 3, tab: 'app-2' }, 'chat-1', new AbortController().signal);
		vi.unstubAllGlobals();
		expect(run.mock.calls.map((c) => c[0])).not.toContain('freezeFrame');
	});
});
