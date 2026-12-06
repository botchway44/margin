import { MessageRole } from '#lib/enums/index.ts';
import type { ApiChatMessageData } from '#lib/types/index.ts';
import { estimateRequestTokens, fitForSummary } from '#lib/utils/context-fit.ts';
import { observeRealTokens, resetTokenScale, tokenScale } from '#lib/utils/token-scale.ts';
import { afterEach, describe, expect, it } from 'vitest';

afterEach(() => resetTokenScale());

const msg = (role: string, chars: number) =>
	({ role, content: 'x'.repeat(chars) }) as unknown as ApiChatMessageData;

describe('token scale', () => {
	it('starts at 1 and ignores small differences', () => {
		observeRealTokens(1050, 1000);

		expect(tokenScale()).toBe(1);
	});

	it('learns how far off the estimate was from the number the server reports', () => {
		observeRealTokens(64_000, 20_000);

		expect(tokenScale()).toBeCloseTo(3.2);
	});

	it('compounds with the scale already in use (the estimate it was given is already scaled)', () => {
		observeRealTokens(40_000, 20_000); // x2
		observeRealTokens(60_000, 40_000); // the scaled estimate was 40k, real 60k: x1.5 more

		expect(tokenScale()).toBeCloseTo(3);
	});

	it('is capped', () => {
		observeRealTokens(1_000_000, 1000);

		expect(tokenScale()).toBe(8);
	});

	it('makes estimates and summary fitting honest: a chat that looked small is cut once the scale is known', () => {
		const chat = [msg('system', 100), msg('user', 70_000), msg('assistant', 70_000), msg('user', 70_000), msg('assistant', 70_000), msg('user', 100)];
		const limit = 24_000;

		// Looks like 80k characters per 20k tokens... about 40k tokens: over the limit already.
		expect(estimateRequestTokens(chat)).toBeGreaterThan(limit);

		const small = [msg('system', 100), msg('user', 40_000), msg('assistant', 40_000), msg('user', 100), msg('assistant', 100)];

		expect(estimateRequestTokens(small)).toBeLessThan(limit); // fits by the plain estimate
		expect(fitForSummary(small, limit)).toBe(small); // so it is sent as is

		observeRealTokens(3 * estimateRequestTokens(small), estimateRequestTokens(small)); // the server says 3x

		expect(estimateRequestTokens(small)).toBeGreaterThan(limit); // now it is known to be too big
		expect(estimateRequestTokens(fitForSummary(small, limit))).toBeLessThanOrEqual(limit);
	});
});
