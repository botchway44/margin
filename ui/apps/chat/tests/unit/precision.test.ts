import { normalizeFloatingPoint, normalizeNumber } from '#lib/utils/precision.ts';
import { describe, expect, it, vi } from 'vitest';

// Mock the constants module to avoid the missing @ggml-org/llama-ui/enums dependency
vi.mock('#lib/constants/index.ts', () => ({
	PRECISION_MULTIPLIER: 1000000
}));

describe('normalizeFloatingPoint', () => {
	it('rounds a number with floating-point noise to 6 decimal places', () => {
		expect(normalizeFloatingPoint(0.949999988079071)).toBe(0.95);
		expect(normalizeFloatingPoint(0.1 + 0.2)).toBe(0.3);
	});

	it('returns the value unchanged when it is already exact', () => {
		expect(normalizeFloatingPoint(1)).toBe(1);
		expect(normalizeFloatingPoint(0)).toBe(0);
		expect(normalizeFloatingPoint(-2.5)).toBe(-2.5);
	});

	it('passes non-number values through untouched', () => {
		expect(normalizeFloatingPoint('0.95')).toBe('0.95');
		expect(normalizeFloatingPoint(null)).toBe(null);
		expect(normalizeFloatingPoint(undefined)).toBe(undefined);
		expect(normalizeFloatingPoint({})).toEqual({});
	});

	it('handles negative numbers and very small values', () => {
		expect(normalizeFloatingPoint(-0.949999988079071)).toBe(-0.95);
		expect(normalizeFloatingPoint(1e-7)).toBe(0);
	});
});

describe('normalizeNumber', () => {
	it('rounds a number with floating-point noise to 6 decimal places', () => {
		expect(normalizeNumber(0.949999988079071)).toBe(0.95);
		expect(normalizeNumber(0.1 + 0.2)).toBe(0.3);
	});

	it('returns the value unchanged when it is already exact', () => {
		expect(normalizeNumber(42)).toBe(42);
		expect(normalizeNumber(0)).toBe(0);
	});

	it('handles negative numbers', () => {
		expect(normalizeNumber(-0.949999988079071)).toBe(-0.95);
	});
});