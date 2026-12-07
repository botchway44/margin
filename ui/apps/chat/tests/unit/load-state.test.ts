import { describe, expect, it } from 'vitest';
import { loadState } from '#lib/utils/load-state.ts';

describe('what a list shows while loading', () => {
	it('shows skeletons until the first answer, never the empty message', () => {
		expect(loadState({ count: 0, failed: false, loaded: false })).toBe('loading');
	});

	it('shows the empty message only after loading finished with nothing', () => {
		expect(loadState({ count: 0, failed: false, loaded: true })).toBe('empty');
	});

	it('shows an error when the store cannot be reached and nothing is held', () => {
		expect(loadState({ count: 0, failed: true, loaded: false })).toBe('error');
	});

	it('keeps the content when a later refresh fails or while it refreshes', () => {
		expect(loadState({ count: 3, failed: true, loaded: true })).toBe('ready');
		expect(loadState({ count: 3, failed: false, loaded: true })).toBe('ready');
	});
});
