import { signedInMark } from '#lib/utils/schedule-label.ts';
import { describe, expect, it } from 'vitest';

describe('signedInMark', () => {
	it('marks a job that uses the signed-in browser', () => {
		expect(signedInMark({ signedIn: true })).toBe(' · signed-in browser');
	});

	it('marks nothing for a job that does not, or an older job without the field', () => {
		expect(signedInMark({ signedIn: false })).toBe('');
		expect(signedInMark({})).toBe('');
	});
});
