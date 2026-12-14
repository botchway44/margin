import { describe, expect, it } from 'vitest';
import { autoAskWanted, canAskNow } from '#lib/utils/model-switch.ts';

// S5: the chooser's "is ready" screen opens #/models/<id>?use=1. That asks S4's one question at once, under the same rules as the button.
describe('opening a model page with ?use=1', () => {
	it('wants the question only for use=1', () => {
		expect(autoAskWanted(new URLSearchParams('use=1'))).toBe(true);
		expect(autoAskWanted(new URLSearchParams(''))).toBe(false);
		expect(autoAskWanted(new URLSearchParams('use=0'))).toBe(false);
		expect(autoAskWanted(new URLSearchParams('use=yes'))).toBe(false);
	});

	it('asks only when the button itself would be enabled (same disabled reasons)', () => {
		const ok = { busy: false, changing: false, inApp: true, reason: '', tooBig: false };

		expect(canAskNow(ok)).toBe(true);
		expect(canAskNow({ ...ok, inApp: false })).toBe(false);
		expect(canAskNow({ ...ok, changing: true })).toBe(false);
		expect(canAskNow({ ...ok, tooBig: true })).toBe(false);
		expect(canAskNow({ ...ok, reason: 'This model is in use.' })).toBe(false);
		expect(canAskNow({ ...ok, busy: true })).toBe(false);
	});
});

describe('where the question comes from', () => {
	it('reads ?use=1 from the hash route the app uses', async () => {
		const { autoAskFromHash } = await import('#lib/utils/model-switch.ts');

		expect(autoAskFromHash('#/models/medium?use=1')).toBe(true);
		expect(autoAskFromHash('#/models/medium')).toBe(false);
		expect(autoAskFromHash('')).toBe(false);
	});
});
