import { describe, expect, it } from 'vitest';
import { briefLine } from '#lib/utils/home-brief.ts';
import type { BriefPart } from '#lib/utils/home-brief.ts';

const text = (parts: BriefPart[]) => parts.map((p) => p.text).join('');

describe('briefLine with urgent needs', () => {
	it('returns the same result as two-argument call when needs is 0', () => {
		expect(text(briefLine(0, 0, 0))).toBe(text(briefLine(0, 0)));
		expect(text(briefLine(2, 0, 0))).toBe(text(briefLine(2, 0)));
		expect(text(briefLine(0, 3, 0))).toBe(text(briefLine(0, 3)));
		expect(text(briefLine(2, 3, 0))).toBe(text(briefLine(2, 3)));
	});

	it('formats one urgent item correctly', () => {
		expect(text(briefLine(0, 0, 1))).toBe('1 urgent item needs you.');
	});

	it('formats multiple urgent items correctly', () => {
		expect(text(briefLine(0, 0, 3))).toBe('3 urgent items need you.');
	});

	it('combines urgent items with todos', () => {
		expect(text(briefLine(1, 0, 2))).toBe('2 urgent items need you. You have 1 to-do waiting.');
	});
});