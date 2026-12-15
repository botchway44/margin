import { CHROME_HEIGHT, chromeLayout, FORWARD_MORE_BELOW, KEY_MORE_BELOW } from '#lib/utils/browser-chrome-layout.ts';
import { describe, expect, it } from 'vitest';

describe('chromeLayout: what the browser bar keeps in view at each panel width', () => {
	it('keeps everything from 420 px up (the unmeasured width too)', () => {
		for (const width of [0, 420, 440, 600, 900]) {
			expect(chromeLayout(width, false)).toEqual({ compact: false, forwardInMore: false, keyInMore: false });
		}
	});

	it('moves Forward into More below 420 px, and the key too below 360 px', () => {
		expect(chromeLayout(FORWARD_MORE_BELOW - 1, false)).toMatchObject({ forwardInMore: true, keyInMore: false });
		expect(chromeLayout(KEY_MORE_BELOW, false)).toMatchObject({ forwardInMore: true, keyInMore: false });
		expect(chromeLayout(KEY_MORE_BELOW - 1, false)).toMatchObject({ forwardInMore: true, keyInMore: true });
		expect(chromeLayout(300, false)).toMatchObject({ forwardInMore: true, keyInMore: true });
	});

	it('says compact (one row, tabs as a count) whatever the panel width', () => {
		expect(chromeLayout(900, true).compact).toBe(true);
		expect(chromeLayout(320, true)).toEqual({ compact: true, forwardInMore: true, keyInMore: true });
	});

	it('is monotonic: a wider panel never hides what a narrower one showed', () => {
		let seen = { forwardInMore: true, keyInMore: true };

		for (let width = 300; width <= 900; width += 10) {
			const now = chromeLayout(width, false);

			expect(now.forwardInMore <= seen.forwardInMore).toBe(true);
			expect(now.keyInMore <= seen.keyInMore).toBe(true);
			seen = now;
		}
	});

	it('has one fixed height per mode, so the page never jumps when a tab opens', () => {
		expect(CHROME_HEIGHT).toEqual({ compact: 53, wide: 65 });
	});
});
