import { CHROME_HEIGHT, chromeLayout, MORE_BELOW } from '#lib/utils/browser-chrome-layout.ts';
import { describe, expect, it } from 'vitest';

describe('chromeLayout: what the browser bar keeps in view at each panel width', () => {
	it('keeps everything from 420 px up in the two-row bar (the unmeasured width too)', () => {
		for (const width of [0, 420, 440, 600, 900]) {
			expect(chromeLayout(width, false)).toEqual({ compact: false, forwardInMore: false, keyInMore: false, reloadInMore: false });
		}
	});

	it('moves Forward into More below 420 px, and the key too below 360 px', () => {
		expect(chromeLayout(MORE_BELOW.wide.forward - 1, false)).toMatchObject({ forwardInMore: true, keyInMore: false });
		expect(chromeLayout(MORE_BELOW.wide.key, false)).toMatchObject({ forwardInMore: true, keyInMore: false });
		expect(chromeLayout(MORE_BELOW.wide.key - 1, false)).toMatchObject({ forwardInMore: true, keyInMore: true });
		expect(chromeLayout(300, false)).toMatchObject({ forwardInMore: true, keyInMore: true, reloadInMore: false });
	});

	it('the one 44 px row has the same order but needs more room, and Reload goes last', () => {
		expect(chromeLayout(900, true)).toEqual({ compact: true, forwardInMore: false, keyInMore: false, reloadInMore: false });
		expect(chromeLayout(MORE_BELOW.compact.forward - 1, true)).toMatchObject({ forwardInMore: true, keyInMore: false });
		expect(chromeLayout(MORE_BELOW.compact.key - 1, true)).toMatchObject({ forwardInMore: true, keyInMore: true, reloadInMore: false });
		expect(chromeLayout(MORE_BELOW.compact.reload - 1, true)).toEqual({ compact: true, forwardInMore: true, keyInMore: true, reloadInMore: true });
		expect(chromeLayout(320, true).reloadInMore).toBe(true);
	});

	it('is monotonic: a wider panel never hides what a narrower one showed', () => {
		for (const compact of [false, true]) {
			let seen = { forwardInMore: true, keyInMore: true, reloadInMore: true };

			for (let width = 300; width <= 900; width += 10) {
				const now = chromeLayout(width, compact);

				expect(now.forwardInMore <= seen.forwardInMore).toBe(true);
				expect(now.keyInMore <= seen.keyInMore).toBe(true);
				expect(now.reloadInMore <= seen.reloadInMore).toBe(true);
				seen = now;
			}
		}
	});

	it('a control only moves after a more important one: Forward before the key before Reload', () => {
		for (const compact of [false, true]) {
			for (let width = 300; width <= 900; width += 5) {
				const l = chromeLayout(width, compact);

				expect(!l.keyInMore || l.forwardInMore).toBe(true);
				expect(!l.reloadInMore || l.keyInMore).toBe(true);
			}
		}
	});

	it('has one fixed height per mode, so the page never jumps when a tab opens', () => {
		expect(CHROME_HEIGHT).toEqual({ compact: 53, wide: 65 });
	});
});
