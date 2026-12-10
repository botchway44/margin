import { fingerprint } from '#lib/utils/text-fingerprint.ts';
import { describe, expect, it } from 'vitest';

describe('fingerprint', () => {
	it('returns a 16-character hex string for empty input', () => {
		const result = fingerprint('');
		expect(result).toHaveLength(16);
		expect(result).toMatch(/^[0-9a-f]{16}$/);
	});

	it('returns the same fingerprint for identical strings', () => {
		const text = 'hello world';
		expect(fingerprint(text)).toBe(fingerprint(text));
	});

	it('returns different fingerprints for different strings', () => {
		expect(fingerprint('hello')).not.toBe(fingerprint('world'));
	});

	it('is case-sensitive', () => {
		expect(fingerprint('Hello')).not.toBe(fingerprint('hello'));
	});

	it('distinguishes character order', () => {
		expect(fingerprint('ab')).not.toBe(fingerprint('ba'));
	});

	it('produces a 16-char hex string for single characters', () => {
		const result = fingerprint('a');
		expect(result).toHaveLength(16);
		expect(result).toMatch(/^[0-9a-f]{16}$/);
	});

	it('produces a 16-char hex string for unicode characters', () => {
		const result = fingerprint('😀');
		expect(result).toHaveLength(16);
		expect(result).toMatch(/^[0-9a-f]{16}$/);
	});

	it('produces a 16-char hex string for whitespace', () => {
		const result = fingerprint(' ');
		expect(result).toHaveLength(16);
		expect(result).toMatch(/^[0-9a-f]{16}$/);
	});

	it('produces a 16-char hex string for newline', () => {
		const result = fingerprint('\n');
		expect(result).toHaveLength(16);
		expect(result).toMatch(/^[0-9a-f]{16}$/);
	});

	it('handles large strings without error', () => {
		const large = 'x'.repeat(100_000);
		const result = fingerprint(large);
		expect(result).toHaveLength(16);
		expect(result).toMatch(/^[0-9a-f]{16}$/);
	});

	it('returns consistent results for large strings', () => {
		const large = 'a'.repeat(50_000);
		expect(fingerprint(large)).toBe(fingerprint(large));
	});

	it('distinguishes strings that differ only at the end', () => {
		const base = 'x'.repeat(1000);
		expect(fingerprint(base)).not.toBe(fingerprint(base + 'y'));
	});

	it('distinguishes strings that differ only at the start', () => {
		const base = 'x'.repeat(1000);
		expect(fingerprint(base)).not.toBe(fingerprint('y' + base));
	});

	it('produces different fingerprints for strings of different lengths with same chars', () => {
		expect(fingerprint('aa')).not.toBe(fingerprint('aaa'));
	});

	it('keeps its exact values (stored fingerprints must keep matching)', () => {
		expect(fingerprint("")).toBe('811c9dc501000193');
		expect(fingerprint("a")).toBe('e40c292c759b8691');
		expect(fingerprint("hello world")).toBe('d58b3fa7ac510a32');
		expect(fingerprint("abc")).toBe('1a47e90bca8690ed');
		expect(fingerprint("héllo 😀")).toBe('4dfa2d50b7a70656');
	});
});
