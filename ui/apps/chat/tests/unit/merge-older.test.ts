import { keepScrollAfterPrepend,mergeOlder, shouldLoadMore } from '#lib/utils/merge-older.ts';
import { describe, expect, it } from 'vitest';

describe('mergeOlder', () => {
	it('returns older messages followed by current ones, oldest first', () => {
		const current = [{ id: '3' }, { id: '4' }];
		const older = [{ id: '1' }, { id: '2' }];

		expect(mergeOlder(current, older)).toEqual([
			{ id: '1' },
			{ id: '2' },
			{ id: '3' },
			{ id: '4' }
		]);
	});

	it('removes duplicates keeping the current copy', () => {
		const current = [{ id: '2', text: 'current' }];
		const older = [{ id: '1' }, { id: '2', text: 'older' }];

		expect(mergeOlder(current, older)).toEqual([{ id: '1' }, { id: '2', text: 'current' }]);
	});

	it('handles empty inputs', () => {
		expect(mergeOlder([], [])).toEqual([]);
		expect(mergeOlder([{ id: '1' }], [])).toEqual([{ id: '1' }]);
		expect(mergeOlder([], [{ id: '1' }])).toEqual([{ id: '1' }]);
	});

	it('does not mutate its arguments', () => {
		const current = [{ id: '2' }];
		const older = [{ id: '1' }, { id: '2' }];
		const currentCopy = [...current];
		const olderCopy = [...older];

		mergeOlder(current, older);
		expect(current).toEqual(currentCopy);
		expect(older).toEqual(olderCopy);
	});
});

describe('shouldLoadMore', () => {
	it('returns true when hasMore, not loading, and scrollTop <= threshold', () => {
		expect(shouldLoadMore(50, 100, true, false)).toBe(true);
		expect(shouldLoadMore(100, 100, true, false)).toBe(true);
	});

	it('returns false when hasMore is false', () => {
		expect(shouldLoadMore(50, 100, false, false)).toBe(false);
	});

	it('returns false when loading', () => {
		expect(shouldLoadMore(50, 100, true, true)).toBe(false);
	});

	it('returns false when scrollTop > threshold', () => {
		expect(shouldLoadMore(150, 100, true, false)).toBe(false);
	});
});

describe('keepScrollAfterPrepend', () => {
	it('returns scrollTopBefore + height difference when positive', () => {
		expect(keepScrollAfterPrepend(100, 150, 50)).toBe(100);
		expect(keepScrollAfterPrepend(200, 300, 100)).toBe(200);
	});

	it('never returns a negative value', () => {
		expect(keepScrollAfterPrepend(300, 100, 50)).toBe(0);
		expect(keepScrollAfterPrepend(200, 100, 0)).toBe(0);
	});
});
