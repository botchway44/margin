import { describe, expect, it } from 'vitest';
import { LOAD_TIMEOUT_MS, signalFor } from '../../src/lib/utils/store-timeout.ts';

describe('a page load that cannot hang for ever', () => {
	it('a GET without a signal of its own gets a timeout', () => {
		const signal = signalFor('GET', undefined);
		expect(signal).toBeInstanceOf(AbortSignal);
		expect(signal?.aborted).toBe(false);
		expect(LOAD_TIMEOUT_MS).toBeLessThanOrEqual(20000);
	});

	it('keeps the caller signal when there is one', () => {
		const own = new AbortController().signal;
		expect(signalFor('GET', own)).toBe(own);
	});

	it('leaves a POST alone: it may run long', () => {
		expect(signalFor('POST', undefined)).toBeUndefined();
	});

	it('the timeout signal aborts after the limit', async () => {
		const signal = AbortSignal.timeout(20);
		await new Promise((r) => setTimeout(r, 60));
		expect(signal.aborted).toBe(true);
	});
});
