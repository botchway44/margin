import { beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn() }));

vi.mock('svelte-sonner', () => ({ toast }));

import { explainStoreError, noteStoreBuild, NEWER_SERVICE_TEXT, resetStoreStaleForTests } from '#lib/services/store-stale.ts';

describe('a store older than the app', () => {
	beforeEach(() => {
		resetStoreStaleForTests();
		toast.error.mockClear();
		toast.info.mockClear();
		delete (globalThis as { window?: unknown }).window;
	});

	it('turns an unknown route (404) into a plain sentence, never the raw reply', () => {
		const text = explainStoreError(404, '{"error":"unknown action: roundrun"}');

		expect(text).toBe(NEWER_SERVICE_TEXT);
		expect(text).not.toMatch(/unknown action|404|bad request/i);
	});
	it('leaves other errors alone', () => {
		expect(explainStoreError(409, 'ConstraintError')).toBe('ConstraintError');
		expect(explainStoreError(404, 'the sandbox is not enabled')).toBe('the sandbox is not enabled');
		expect(explainStoreError(400, 'bad request: id')).toBe('bad request: id'); // could be a real bad request
	});
	it('a 400 is explained only when the app already knows the store is older', () => {
		noteStoreBuild('stale');

		expect(explainStoreError(400, "bad request: 'id'")).toBe(NEWER_SERVICE_TEXT);
	});
	it('asks once with a Restart button in the desktop app, and not again', () => {
		(globalThis as { window?: unknown }).window = { desktop: { services: { run: vi.fn() } } };
		explainStoreError(404, 'not found');
		explainStoreError(404, 'not found');

		expect(toast.error).toHaveBeenCalledTimes(1);
		const [message, options] = toast.error.mock.calls[0];

		expect(String(message)).toMatch(/background service/i);
		expect(options.action.label).toBe('Restart');
		expect(options.cancel.label).toBe('Not now');
	});
	it('outside the desktop app there is no button, only how to do it by hand', () => {
		explainStoreError(404, 'not found');
		const [, options] = toast.error.mock.calls[0];

		expect(options.action).toBeUndefined();
		expect(String(options.description)).toContain('./run.sh');
	});
});
