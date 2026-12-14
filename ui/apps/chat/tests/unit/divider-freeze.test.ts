import { executeBrowserTool } from '#lib/services/browser.service.ts';
import { BROWSER_TOOLS, toRequest } from '#lib/utils/browser-tool.ts';
import { DividerFreeze, FREEZE_WAIT_MS, type FreezeShot, readFreezeShot } from '#lib/utils/divider-freeze.ts';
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
	const machine = new DividerFreeze({
		bringBack: () => { log.push('bringBack');

 return bringBack(); },
		capture: cap,
		show: (s) => { log.push(s ? 'show' : 'hide'); shown.push(s); },
		stepAside: () => log.push('stepAside')
	});

	return { bringBack, cap, log, machine, placed: () => placed(), shown };
}

describe('the divider freeze: what the person sees while dragging', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('a press without a move asks for nothing and steps nothing aside', async () => {
		const t = setup();

		t.machine.down();
		await t.machine.move(0);
		await t.machine.move(3); // the slop is "more than 3"
		await t.machine.up();
		expect(t.cap).not.toHaveBeenCalled();
		expect(t.log).toEqual([]);
		expect(t.machine.state).toBe('idle');
	});

	it('asks once, on the first move past 3 px, BEFORE the page steps aside, then shows the picture first', async () => {
		const t = setup();

		t.machine.down();
		await t.machine.move(4);
		await t.machine.move(9);
		await t.machine.move(40);
		expect(t.cap).toHaveBeenCalledTimes(1);
		expect(t.log).toEqual(['capture', 'show', 'stepAside']);
		expect(t.machine.state).toBe('aside');
	});

	it('on release the picture goes only AFTER the page is placed', async () => {
		const t = setup();

		t.machine.down();
		await t.machine.move(10);
		const up = t.machine.up();

		expect(t.log.at(-1)).toBe('bringBack');
		expect(t.shown.at(-1)).toEqual(SHOT); // still showing while the page is being placed
		t.placed();
		await up;
		expect(t.log.slice(-3)).toEqual(['bringBack', 'placed', 'hide']);
		expect(t.machine.state).toBe('idle');
	});

	it('a refused or failed picture falls back to today: the page steps aside, no picture', async () => {
		for (const capture of [async () => null, async () => { throw new Error('boom'); }]) {
			const t = setup(capture);

			t.machine.down();
			await t.machine.move(10);
			expect(t.log).toEqual(['capture', 'hide', 'stepAside']);
			expect(t.shown).toEqual([null]);
			expect(t.machine.state).toBe('aside');
		}
	});

	it('a picture that takes too long is given up on, and the page steps aside', async () => {
		const t = setup(() => new Promise<FreezeShot | null>(() => {}));

		t.machine.down();
		const moved = t.machine.move(10);

		await vi.advanceTimersByTimeAsync(FREEZE_WAIT_MS + 1);
		await moved;
		expect(t.log).toEqual(['capture', 'hide', 'stepAside']);
	});

	it('letting go while the picture is on its way drops it: the page never stepped aside', async () => {
		let answer: (s: FreezeShot) => void = () => {};

		const t = setup(() => new Promise<FreezeShot | null>((resolve) => { answer = resolve; }));

		t.machine.down();
		const moved = t.machine.move(10);

		await t.machine.up();
		answer(SHOT);
		await moved;
		expect(t.log).toEqual(['capture']);
		expect(t.bringBack).not.toHaveBeenCalled();
		expect(t.machine.state).toBe('idle');
	});

	it('the page changing under the picture drops the picture and keeps the page aside', async () => {
		const t = setup();

		t.machine.down();
		await t.machine.move(10);
		t.machine.dropPicture();
		expect(t.log.slice(-1)).toEqual(['hide']);
		expect(t.machine.state).toBe('aside');
	});

	it('the panel closing in the middle clears the picture and a late answer does nothing', async () => {
		let answer: (s: FreezeShot) => void = () => {};

		const t = setup(() => new Promise<FreezeShot | null>((resolve) => { answer = resolve; }));

		t.machine.down();
		const moved = t.machine.move(10);

		t.machine.destroy();
		answer(SHOT);
		await moved;
		expect(t.log).toEqual(['capture', 'hide']);
		expect(t.machine.state).toBe('idle');

		const u = setup();

		u.machine.down();
		await u.machine.move(10);
		u.machine.destroy();
		expect(u.log.at(-1)).toBe('hide');
	});

	it('a second drag right after the first starts clean', async () => {
		const t = setup();

		t.machine.down();
		await t.machine.move(10);
		const up = t.machine.up();

		t.placed();
		await up;
		t.log.length = 0;
		t.machine.down();
		await t.machine.move(10);
		expect(t.log).toEqual(['capture', 'show', 'stepAside']);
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
