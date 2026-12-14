// The two toasts that used to echo error.message (models status cancel, the Mark up send) now go through describeError.
import { describe, expect, it } from 'vitest';

import { describeError, GENERIC_TEXT, OFFLINE_TEXT } from '#lib/services/store-error.ts';

describe('describeError, as the cancel and send toasts now use it', () => {
	it('a plain Error("boom") is not echoed raw: it is not a readable sentence', () => {
		// readable() needs >8 chars with a space and no JSON/stack markers, so "boom" fails and the generic sentence shows
		expect(describeError(new Error('boom'))).toBe(GENERIC_TEXT);
		expect(describeError(new Error('boom'))).not.toBe('boom');
	});

	it('an Error whose text is store JSON returns GENERIC_TEXT', () => {
		expect(describeError(new Error('{"error":"bad request: \'id\'"}'))).toBe(GENERIC_TEXT);
	});

	it('a TypeError("Failed to fetch") returns OFFLINE_TEXT', () => {
		expect(describeError(new TypeError('Failed to fetch'))).toBe(OFFLINE_TEXT);
	});

	it('a readable sentence is returned as is', () => {
		const sentence = 'That model is not downloading right now.';

		expect(describeError(new Error(sentence))).toBe(sentence);
	});
});