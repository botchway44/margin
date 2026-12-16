// A menu over the live page: the page becomes a still picture and steps aside at once; it is placed again, then the picture goes, when the menu closes (utils/menu-still.ts).
import type { FreezeShot } from '#lib/utils/divider-freeze.ts';
import { MenuStill } from '#lib/utils/menu-still.ts';
import { describe, expect, it, vi } from 'vitest';

const shot: FreezeShot = { height: 300, url: 'data:image/png;base64,AA==', width: 400 };

function rig(capture: () => Promise<FreezeShot | null>, key = () => 'tab1|a') {
	const log: string[] = [];

	let failed = false;
	let shown: FreezeShot | null = null;

	const still = new MenuStill({
		bringBack: async () => void log.push('back'),
		capture: () => (log.push('capture'), capture()),
		key,
		onfailed: (f) => (failed = f),
		show: (s) => ((shown = s), void log.push(s ? 'show' : 'clear')),
		stepAside: () => void log.push('aside')
	});

	return { failed: () => failed, log, shown: () => shown, still };
}

describe('the page under a menu', () => {
	it('takes the picture BEFORE the page steps aside (a capture asked for at the same time as the undock comes back empty), then steps aside and shows it in the same tick', async () => {
		const r = rig(async () => shot);

		await r.still.open();

		expect(r.log).toEqual(['capture', 'aside', 'show']);
		expect(r.shown()).toEqual(shot);
		expect(r.failed()).toBe(false);
	});

	it('with no picture the page is still hidden while the menu is open, and it says so', async () => {
		const r = rig(async () => null);

		await r.still.open();

		expect(r.log).toContain('aside');
		expect(r.shown()).toBeNull();
		expect(r.failed()).toBe(true);
	});

	it('a capture that throws is the same as none', async () => {
		const r = rig(async () => { throw new Error('refused'); });

		await r.still.open();

		expect(r.failed()).toBe(true);
	});

	it('closing places the page again first, then removes the picture and the note', async () => {
		const r = rig(async () => shot);

		await r.still.open();
		r.log.length = 0;
		await r.still.close();

		expect(r.log).toEqual(['back', 'clear']);
		expect(r.shown()).toBeNull();
		expect(r.still.isAside).toBe(false);
	});

	it('closing when nothing was opened does nothing, and opening twice asks once', async () => {
		const r = rig(async () => shot);

		await r.still.close();
		await r.still.open();
		await r.still.open();

		expect(r.log.filter((l) => l === 'capture')).toHaveLength(1);
		expect(r.log.filter((l) => l === 'back')).toHaveLength(0);
	});

	it('a picture that arrives after the menu closed is never shown', async () => {
		let release: (s: FreezeShot) => void = () => undefined;

		const r = rig(() => new Promise<FreezeShot>((res) => (release = res)));
		const opening = r.still.open();

		await r.still.close();
		release(shot);
		await opening;

		expect(r.shown()).toBeNull();
	});

	it('a picture of another page (the tab changed while it was taken) is not shown', async () => {
		let at = 'tab1|a';
		let release: (s: FreezeShot) => void = () => undefined;

		const r = rig(() => new Promise<FreezeShot>((res) => (release = res)), () => at);
		const opening = r.still.open();

		at = 'tab2|b';
		release(shot);
		await opening;

		expect(r.shown()).toBeNull();
	});

	it('destroy leaves nothing behind', async () => {
		const r = rig(async () => shot);

		await r.still.open();
		r.still.destroy();

		expect(r.shown()).toBeNull();
		expect(r.still.isAside).toBe(false);
	});

	it('a picture of another page than the one on show when it arrives is not shown, and the blank area says why', async () => {
		let at = 'tab1|a';
		let release: (s: FreezeShot) => void = () => undefined;

		const r = rig(() => new Promise<FreezeShot>((res) => (release = res)), () => at);
		const opening = r.still.open();

		at = 'tab2|b'; // no pageChanged call reached it: the arrival itself notices
		release(shot);
		await opening;

		expect(r.shown()).toBeNull();
		expect(r.failed()).toBe(true);
	});

	it('the page changing while the menu is open drops the still and says the page is hidden (another tab, another address, another chat)', async () => {
		const r = rig(async () => shot);

		await r.still.open();
		r.still.pageChanged('tab1|a'); // the same page: nothing

		expect(r.shown()).toEqual(shot);

		r.still.pageChanged('tab2|b');

		expect(r.shown()).toBeNull();
		expect(r.failed()).toBe(true);
	});

	it('a picture still being taken when the page changed is never shown', async () => {
		let release: (s: FreezeShot) => void = () => undefined;

		const r = rig(() => new Promise<FreezeShot>((res) => (release = res)));
		const opening = r.still.open();

		r.still.pageChanged('tab2|b');
		release(shot);
		await opening;

		expect(r.shown()).toBeNull();
	});

	it('pageChanged with no menu open does nothing', () => {
		const r = rig(async () => shot);

		r.still.pageChanged('other');

		expect(r.log).toEqual([]);
		expect(r.failed()).toBe(false);
	});
});

describe('the wait for the picture leaves no timer behind', () => {
	it('is cleared once the picture came, and on destroy', async () => {
		vi.useFakeTimers();

		try {
			const r = rig(async () => shot);

			await r.still.open();

			expect(vi.getTimerCount()).toBe(0);

			let release: (s: FreezeShot) => void = () => undefined;

			const slow = rig(() => new Promise<FreezeShot>((res) => (release = res)));
			const opening = slow.still.open();

			expect(vi.getTimerCount()).toBe(1);
			slow.still.destroy();
			expect(vi.getTimerCount()).toBe(0);
			release(shot);
			await opening;
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('a picture taken ahead, when the pointer is on the button that opens a menu', () => {
	it('is used at once: no capture at open, the page steps aside and the picture shows in the same tick', async () => {
		const r = rig(async () => shot);

		r.still.prepare();
		await new Promise((res) => setTimeout(res, 0));
		r.log.length = 0;
		await r.still.open();

		expect(r.log).toEqual(['aside', 'show']);
		expect(r.shown()).toEqual(shot);
	});

	it('is taken once a second at most, and never while a menu is open', async () => {
		const r = rig(async () => shot);

		r.still.prepare();
		r.still.prepare();
		await new Promise((res) => setTimeout(res, 0));
		r.still.prepare();

		expect(r.log.filter((l) => l === 'capture')).toHaveLength(1);

		await r.still.open();
		r.log.length = 0;
		r.still.prepare();

		expect(r.log).toEqual([]);
	});

	it('is of one page only: for another page it is not used (the picture is taken again)', async () => {
		let at = 'tab1|a';

		const r = rig(async () => shot, () => at);

		r.still.prepare();
		await new Promise((res) => setTimeout(res, 0));
		at = 'tab2|b';
		r.log.length = 0;
		await r.still.open();

		expect(r.log[0]).toBe('capture');
	});

	it('the page changing while the first picture is still being taken steps the page aside at once and says so', async () => {
		let release: (s: FreezeShot) => void = () => undefined;

		const r = rig(() => new Promise<FreezeShot>((res) => (release = res)));
		const opening = r.still.open();

		r.still.pageChanged('tab2|b');

		expect(r.log).toContain('aside');
		expect(r.failed()).toBe(true);
		release(shot);
		await opening;
		expect(r.shown()).toBeNull();
	});
});

