import { describe, expect, it } from 'vitest';
import { shouldApplyAtOnce } from '#lib/utils/pwa-update.ts';

describe('shouldApplyAtOnce', () => {
	it('applies a new build at once on a page that has only just opened', () => {
		expect(shouldApplyAtOnce(0)).toBe(true);
		expect(shouldApplyAtOnce(14999)).toBe(true);
	});

	it('asks first once the person may have started something', () => {
		expect(shouldApplyAtOnce(15000)).toBe(false);
		expect(shouldApplyAtOnce(600000)).toBe(false);
	});
});
