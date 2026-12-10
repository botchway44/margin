import { TTLCache } from '#lib/utils/cache-ttl.ts';
import { describe, expect, it } from 'vitest';

describe('TTLCache', () => {
	it('returns null for missing keys', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		expect(cache.get('missing')).toBe(null);
	});

	it('stores and retrieves values within TTL', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		cache.set('key1', 42);
		expect(cache.get('key1')).toBe(42);
	});

	it('returns null for expired entries', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1 });
		cache.set('key1', 42);
		// Wait for expiration
		const start = Date.now();
		while (Date.now() - start < 2) {
			// busy wait
		}
		expect(cache.get('key1')).toBe(null);
	});

	it('respects custom TTL per entry', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		cache.set('short', 1, 1);
		cache.set('long', 2, 5000);

		const start = Date.now();
		while (Date.now() - start < 2) {
			// busy wait
		}

		expect(cache.get('short')).toBe(null);
		expect(cache.get('long')).toBe(2);
	});

	it('evicts oldest entry when maxEntries exceeded', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 10000, maxEntries: 2 });
		cache.set('a', 1);
		cache.set('b', 2);
		cache.set('c', 3); // should evict 'a'

		expect(cache.get('a')).toBe(null);
		expect(cache.get('b')).toBe(2);
		expect(cache.get('c')).toBe(3);
		expect(cache.size).toBe(2);
	});

	it('does not evict when updating existing key at capacity', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 10000, maxEntries: 2 });
		cache.set('a', 1);
		cache.set('b', 2);
		cache.set('a', 10); // update existing, should not evict

		expect(cache.get('a')).toBe(10);
		expect(cache.get('b')).toBe(2);
		expect(cache.size).toBe(2);
	});

	it('has() returns false for missing keys', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		expect(cache.has('missing')).toBe(false);
	});

	it('has() returns false for expired entries', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1 });
		cache.set('key1', 42);
		const start = Date.now();
		while (Date.now() - start < 2) {
			// busy wait
		}
		expect(cache.has('key1')).toBe(false);
	});

	it('keys() returns only valid keys', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		cache.set('a', 1);
		cache.set('b', 2);
		cache.set('c', 3, 1); // short TTL

		const start = Date.now();
		while (Date.now() - start < 2) {
			// busy wait
		}

		const keys = cache.keys();
		expect(keys).toContain('a');
		expect(keys).toContain('b');
		expect(keys).not.toContain('c');
		expect(keys.length).toBe(2);
	});

	it('prune() removes expired entries and returns count', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		cache.set('a', 1);
		cache.set('b', 2, 1); // short TTL
		cache.set('c', 3, 1); // short TTL

		const start = Date.now();
		while (Date.now() - start < 2) {
			// busy wait
		}

		const pruned = cache.prune();
		expect(pruned).toBe(2);
		expect(cache.size).toBe(1);
		expect(cache.get('a')).toBe(1);
	});

	it('delete() removes entry and returns true', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		cache.set('key1', 42);
		expect(cache.delete('key1')).toBe(true);
		expect(cache.get('key1')).toBe(null);
	});

	it('delete() returns false for missing keys', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		expect(cache.delete('missing')).toBe(false);
	});

	it('clear() removes all entries', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		cache.set('a', 1);
		cache.set('b', 2);
		cache.clear();
		expect(cache.size).toBe(0);
		expect(cache.get('a')).toBe(null);
		expect(cache.get('b')).toBe(null);
	});

	it('touch() refreshes TTL for existing entry', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		cache.set('key1', 42);
		expect(cache.touch('key1')).toBe(true);
		expect(cache.get('key1')).toBe(42);
	});

	it('touch() returns false for missing keys', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		expect(cache.touch('missing')).toBe(false);
	});

	it('touch() returns false for expired entries', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1 });
		cache.set('key1', 42);
		const start = Date.now();
		while (Date.now() - start < 2) {
			// busy wait
		}
		expect(cache.touch('key1')).toBe(false);
	});

	it('calls onEvict callback when entry expires via get()', () => {
		const evicted: Array<[string, number]> = [];
		const cache = new TTLCache<string, number>({
			ttlMs: 1,
			onEvict: (key, value) => {
				evicted.push([key, value as number]);
			}
		});
		cache.set('key1', 42);

		const start = Date.now();
		while (Date.now() - start < 2) {
			// busy wait
		}

		cache.get('key1');
		expect(evicted.length).toBe(1);
		expect(evicted[0][0]).toBe('key1');
		expect(evicted[0][1]).toBe(42);
	});

	it('calls onEvict callback when entry is deleted', () => {
		const evicted: Array<[string, number]> = [];
		const cache = new TTLCache<string, number>({
			ttlMs: 1000,
			onEvict: (key, value) => {
				evicted.push([key, value as number]);
			}
		});
		cache.set('key1', 42);
		cache.delete('key1');

		expect(evicted.length).toBe(1);
		expect(evicted[0][0]).toBe('key1');
		expect(evicted[0][1]).toBe(42);
	});

	it('calls onEvict callback when entry is evicted due to capacity', () => {
		const evicted: Array<[string, number]> = [];
		const cache = new TTLCache<string, number>({
			ttlMs: 10000,
			maxEntries: 2,
			onEvict: (key, value) => {
				evicted.push([key, value as number]);
			}
		});
		cache.set('a', 1);
		cache.set('b', 2);
		cache.set('c', 3); // evicts 'a'

		expect(evicted.length).toBe(1);
		expect(evicted[0][0]).toBe('a');
		expect(evicted[0][1]).toBe(1);
	});

	it('calls onEvict callback for all entries on clear()', () => {
		const evicted: Array<[string, number]> = [];
		const cache = new TTLCache<string, number>({
			ttlMs: 1000,
			onEvict: (key, value) => {
				evicted.push([key, value as number]);
			}
		});
		cache.set('a', 1);
		cache.set('b', 2);
		cache.clear();

		expect(evicted.length).toBe(2);
		expect(evicted).toContainEqual(['a', 1]);
		expect(evicted).toContainEqual(['b', 2]);
	});

	it('handles empty cache operations gracefully', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		expect(cache.size).toBe(0);
		expect(cache.keys()).toEqual([]);
		expect(cache.prune()).toBe(0);
		expect(cache.get('any')).toBe(null);
		expect(cache.has('any')).toBe(false);
		expect(cache.delete('any')).toBe(false);
		expect(cache.touch('any')).toBe(false);
	});

	it('uses default TTL when not specified', () => {
		const cache = new TTLCache<string, number>();
		cache.set('key1', 42);
		// Default TTL is 5 minutes, so it should still be valid
		expect(cache.get('key1')).toBe(42);
	});

	it('uses default maxEntries when not specified', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 10000 });
		// Default maxEntries is 100
		for (let i = 0; i < 100; i++) {
			cache.set(`key${i}`, i);
		}
		expect(cache.size).toBe(100);

		// Adding one more should evict oldest
		cache.set('key100', 100);
		expect(cache.size).toBe(100);
		expect(cache.get('key0')).toBe(null);
		expect(cache.get('key100')).toBe(100);
	});

	it('handles negative custom TTL', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 1000 });
		cache.set('key1', 42, -100);
		expect(cache.get('key1')).toBe(null);
	});

	it('evicts multiple entries when adding many at capacity', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 10000, maxEntries: 3 });
		cache.set('a', 1);
		cache.set('b', 2);
		cache.set('c', 3);
		cache.set('d', 4); // evicts 'a'
		cache.set('e', 5); // evicts 'b'

		expect(cache.get('a')).toBe(null);
		expect(cache.get('b')).toBe(null);
		expect(cache.get('c')).toBe(3);
		expect(cache.get('d')).toBe(4);
		expect(cache.get('e')).toBe(5);
		expect(cache.size).toBe(3);
	});

	it('prune() returns 0 when no entries are expired', () => {
		const cache = new TTLCache<string, number>({ ttlMs: 10000 });
		cache.set('a', 1);
		cache.set('b', 2);
		expect(cache.prune()).toBe(0);
		expect(cache.size).toBe(2);
	});
});