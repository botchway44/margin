import { beforeEach, describe, expect, it, vi } from 'vitest';

interface ToastOptions {
	componentProps: { desktop: boolean; onDismiss: () => void; onRestart: () => void };
	duration: number;
}

const toast = vi.hoisted(() => ({ custom: vi.fn((_component: object, _options?: ToastOptions) => 7), dismiss: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() }));

vi.mock('svelte-sonner', () => ({ toast }));

import { explainStoreError, noteStoreBuild, NEWER_SERVICE_TEXT, resetStoreStaleForTests } from '#lib/services/store-stale.ts';

describe('a store older than the app', () => {
	beforeEach(() => {
		resetStoreStaleForTests();
		toast.error.mockClear();
		toast.info.mockClear();
		toast.custom.mockClear();
		toast.dismiss.mockClear();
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
	it('asks once, as a neutral notice (not an error toast), and not again', () => {
		(globalThis as { window?: unknown }).window = { desktop: { services: { run: vi.fn() } } };
		explainStoreError(404, 'not found');
		explainStoreError(404, 'not found');

		expect(toast.error).not.toHaveBeenCalled(); // not a failure: never the red variant
		expect(toast.custom).toHaveBeenCalledTimes(1);
		const [, options] = toast.custom.mock.calls[0];

		if (!options) throw new Error('no options');
		expect(options.componentProps.desktop).toBe(true);
		expect(options.duration).toBe(Infinity);
		options.componentProps.onDismiss();
		expect(toast.dismiss).toHaveBeenCalledWith(7);
	});
	it('outside the desktop app there is no Restart, only how to do it by hand', () => {
		explainStoreError(404, 'not found');
		const [, options] = toast.custom.mock.calls[0];

		if (!options) throw new Error('no options');
		expect(options.componentProps.desktop).toBe(false);
	});
});
