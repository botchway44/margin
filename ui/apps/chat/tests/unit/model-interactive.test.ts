import {
	INTERACTIVE_REPEAT_MS,
	resetInteractiveForTests,
	signalInteractive
} from '#lib/services/model-interactive.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('telling the store the person is using the model (C-113: interactive first)', () => {
	const fetchMock = vi.fn(
		async (_url: string, _init?: RequestInit) => new Response('{"ok":true,"cancelled":0}')
	);

	beforeEach(() => {
		resetInteractiveForTests();
		fetchMock.mockClear();
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => vi.unstubAllGlobals());

	it('posts to /api/model/interactive', () => {
		signalInteractive(1000);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0];

		expect(url).toMatch(/\/api\/model\/interactive$/);
		expect(init?.method).toBe('POST');
	});

	it('does not repeat on every keystroke: once per INTERACTIVE_REPEAT_MS', () => {
		signalInteractive(1000);
		signalInteractive(1000 + 100);
		signalInteractive(1000 + INTERACTIVE_REPEAT_MS - 1);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		signalInteractive(1000 + INTERACTIVE_REPEAT_MS);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('the repeat stays well inside the 20 s the store waits for', () => {
		expect(INTERACTIVE_REPEAT_MS).toBeLessThanOrEqual(10000);
	});

	it('sending always tells it, even right after a keystroke', () => {
		signalInteractive(1000);
		signalInteractive(1100, true);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('never throws or shows an error when the store is old or off', async () => {
		fetchMock.mockRejectedValueOnce(new Error('offline'));
		expect(() => signalInteractive(1000)).not.toThrow();
		await Promise.resolve();
	});
});
