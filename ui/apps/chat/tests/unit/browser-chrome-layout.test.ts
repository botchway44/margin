import { CHROME_HEIGHT, chromeLayout, MORE_BELOW } from '#lib/utils/browser-chrome-layout.ts';
import { describe, expect, it } from 'vitest';

describe('chromeLayout: what the browser bar keeps in view at each panel width', () => {
	it('keeps everything from 420 px up (the unmeasured width too), in either bar', () => {
		for (const width of [0, 420, 440, 600, 900]) {
			expect(chromeLayout(width, false)).toEqual({ compact: false, forwardInMore: false, reloadInMore: false });
			expect(chromeLayout(width, true)).toMatchObject({ forwardInMore: false });
		}
	});

	it('moves Forward into More below 420 px; the two-row bar never moves Reload', () => {
		expect(chromeLayout(MORE_BELOW.wide.forward - 1, false)).toEqual({ compact: false, forwardInMore: true, reloadInMore: false });
		expect(chromeLayout(300, false)).toEqual({ compact: false, forwardInMore: true, reloadInMore: false });
	});

	it('the one 44 px row moves Reload too, below 360 px, after Forward', () => {
		expect(chromeLayout(MORE_BELOW.compact.reload, true)).toMatchObject({ forwardInMore: true, reloadInMore: false });
		expect(chromeLayout(MORE_BELOW.compact.reload - 1, true)).toEqual({ compact: true, forwardInMore: true, reloadInMore: true });
		expect(chromeLayout(320, true).reloadInMore).toBe(true);
	});

	it('there is no sign-ins key to fold: the layout has no such field', () => {
		expect(Object.keys(chromeLayout(300, true)).sort()).toEqual(['compact', 'forwardInMore', 'reloadInMore']);
	});

	it('is monotonic and ordered: a wider panel never hides what a narrower one showed, and Reload moves only after Forward', () => {
		for (const compact of [false, true]) {
			let seen = { forwardInMore: true, reloadInMore: true };

			for (let width = 300; width <= 900; width += 5) {
				const now = chromeLayout(width, compact);

				expect(now.forwardInMore <= seen.forwardInMore).toBe(true);
				expect(now.reloadInMore <= seen.reloadInMore).toBe(true);
				expect(!now.reloadInMore || now.forwardInMore).toBe(true);
				seen = now;
			}
		}
	});

	it('has one fixed height per mode, so the page never jumps when a tab opens', () => {
		expect(CHROME_HEIGHT).toEqual({ compact: 53, wide: 37 });
	});
});
