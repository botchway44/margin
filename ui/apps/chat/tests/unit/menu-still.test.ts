// A menu over the live page: the page becomes a still picture and steps aside at once; it is placed again, then the picture goes, when the menu closes (utils/menu-still.ts).
import type { FreezeShot } from '#lib/utils/divider-freeze.ts';
import { MenuStill } from '#lib/utils/menu-still.ts';
import { describe, expect, it } from 'vitest';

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
	it('asks for the picture BEFORE the page steps aside, steps aside at once, then shows the picture', async () => {
		const r = rig(async () => shot);

		await r.still.open();

		expect(r.log).toEqual(['capture', 'clear', 'aside', 'show']);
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
});
