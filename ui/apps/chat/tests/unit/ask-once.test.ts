// The shortcut can reach us twice (the page's key handler and the Edit menu item): a refusal must toast once.
import { createOnce } from '#lib/utils/ask/once.ts';
import { describe, expect, it } from 'vitest';

describe('the same refusal within a moment is said once', () => {
	it('lets the first through and holds the second, then lets one through after the moment', () => {
		let t = 1000;

		const once = createOnce(400, () => t);

		expect(once('seam')).toBe(true);
		t += 100;
		expect(once('seam')).toBe(false);
		expect(once('other')).toBe(true);
		t += 500;
		expect(once('other')).toBe(true);
	});
});
