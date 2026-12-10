import { describe, expect, it } from 'vitest';
import { parentPrefix } from '../../src/lib/utils/parent-prefix';

describe('parentPrefix', () => {
	it('returns prefix unchanged when project is null', () => {
		expect(parentPrefix('Scheduled from', null)).toBe('Scheduled from');
	});

	it('returns prefix unchanged when project is undefined', () => {
		expect(parentPrefix('Scheduled from', undefined)).toBe('Scheduled from');
	});

	it('returns prefix unchanged when project is empty string', () => {
		expect(parentPrefix('Scheduled from', '')).toBe('Scheduled from');
	});

	it('returns prefix unchanged when project is whitespace only', () => {
		expect(parentPrefix('Scheduled from', '   ')).toBe('Scheduled from');
	});

	it('returns "prefix project ›" when project is a non-empty string', () => {
		expect(parentPrefix('Scheduled from', 'Margin')).toBe('Scheduled from Margin ›');
	});

	it('trims whitespace from project', () => {
		expect(parentPrefix('Scheduled from', ' Margin ')).toBe('Scheduled from Margin ›');
	});
});