import { memoizeBounded } from '#lib/utils/memoize-bounded.ts';
import { describe, expect, it } from 'vitest';

describe('memoizeBounded', () => {
	it('returns cached result on subsequent calls with the same key', () => {
		let callCount = 0;
		const fn = (x: number) => {
			callCount++;
			return x * 2;
		};
		const keyOf = (x: number) => String(x);
		const memoized = memoizeBounded(fn, keyOf, 10);

		expect(memoized(3)).toBe(6);
		expect(memoized(3)).toBe(6);
		expect(callCount).toBe(1);
	});

	it('calls fn when keyOf returns null (no caching)', () => {
		let callCount = 0;
		const fn = (x: number) => {
			callCount++;
			return x + 1;
		};
		const keyOf = (_x: number) => null;
		const memoized = memoizeBounded(fn, keyOf, 10);

		expect(memoized(1)).toBe(2);
		expect(memoized(1)).toBe(2);
		expect(callCount).toBe(2);
	});

	it('caches different keys independently', () => {
		let callCount = 0;
		const fn = (x: number) => {
			callCount++;
			return x * 10;
		};
		const keyOf = (x: number) => String(x);
		const memoized = memoizeBounded(fn, keyOf, 10);

		expect(memoized(1)).toBe(10);
		expect(memoized(2)).toBe(20);
		expect(memoized(1)).toBe(10);
		expect(callCount).toBe(2);
	});

	it('clears cache when maxSize is reached before inserting new entry', () => {
		let callCount = 0;
		const fn = (x: number) => {
			callCount++;
			return x;
		};
		const keyOf = (x: number) => String(x);
		const memoized = memoizeBounded(fn, keyOf, 2);

		memoized(1); // cache: {1}
		memoized(2); // cache: {1, 2}
		memoized(3); // cache full (size >= 2), clears, then inserts 3 → {3}
		expect(callCount).toBe(3);

		memoized(1); // 1 was evicted, so fn is called again
		expect(callCount).toBe(4);
		expect(memoized(1)).toBe(1);
		expect(callCount).toBe(4); // now cached
	});

	it('does not clear cache when size is below maxSize', () => {
		let callCount = 0;
		const fn = (x: number) => {
			callCount++;
			return x;
		};
		const keyOf = (x: number) => String(x);
		const memoized = memoizeBounded(fn, keyOf, 5);

		memoized(1);
		memoized(2);
		memoized(1); // should be cached, no clear
		expect(callCount).toBe(2);
	});

	it('handles maxSize of 1 by clearing on every new key', () => {
		let callCount = 0;
		const fn = (x: number) => {
			callCount++;
			return x;
		};
		const keyOf = (x: number) => String(x);
		const memoized = memoizeBounded(fn, keyOf, 1);

		memoized(1); // cache: {1}
		memoized(2); // size >= 1, clears, inserts 2 → {2}
		expect(callCount).toBe(2);

		memoized(2); // cached
		expect(callCount).toBe(2);

		memoized(3); // size >= 1, clears, inserts 3 → {3}
		expect(callCount).toBe(3);
	});

	it('passes all arguments to fn and keyOf correctly', () => {
		const fn = (a: number, b: string) => `${a}-${b}`;
		const keyOf = (a: number, b: string) => `${a}:${b}`;
		const memoized = memoizeBounded(fn, keyOf, 10);

		expect(memoized(1, 'hello')).toBe('1-hello');
		expect(memoized(2, 'world')).toBe('2-world');
		expect(memoized(1, 'hello')).toBe('1-hello');
	});

	it('returns correct result when fn returns undefined', () => {
		let callCount = 0;
		const fn = (_x: number) => {
			callCount++;
			return undefined;
		};
		const keyOf = (x: number) => String(x);
		const memoized = memoizeBounded(fn, keyOf, 10);

		expect(memoized(5)).toBeUndefined();
		expect(memoized(5)).toBeUndefined();
		expect(callCount).toBe(1);
	});

	it('handles keyOf returning different keys for same input (dynamic keys)', () => {
		let counter = 0;
		const fn = (x: number) => x * 2;
		const keyOf = (_x: number) => {
			counter++;
			return `key-${counter}`;
		};
		const memoized = memoizeBounded(fn, keyOf, 10);

		// Each call gets a unique key, so fn is always called
		expect(memoized(1)).toBe(2);
		expect(memoized(1)).toBe(2);
	});

	it('handles maxSize of 0 by clearing before every insert', () => {
		let callCount = 0;
		const fn = (x: number) => {
			callCount++;
			return x;
		};
		const keyOf = (x: number) => String(x);
		const memoized = memoizeBounded(fn, keyOf, 0);

		memoized(1); // cache.size (0) >= 0, clears (no-op), inserts 1 → {1}
		expect(callCount).toBe(1);

		memoized(1); // cache has key 1, returns cached
		expect(callCount).toBe(1);

		memoized(2); // cache.size (1) >= 0, clears, inserts 2 → {2}
		expect(callCount).toBe(2);

		memoized(1); // cache was cleared, calls fn again
		expect(callCount).toBe(3);
	});
});
