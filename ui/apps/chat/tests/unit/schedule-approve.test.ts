import { jobIdFromResult, approveCardState } from '#lib/utils/schedule-approve.ts';
import { describe, expect, it } from 'vitest';

describe('jobIdFromResult', () => {
	it('extracts job id from a valid create result', () => {
		expect(jobIdFromResult('Created j-1a2b3c4d some job details')).toBe('j-1a2b3c4d');
		expect(jobIdFromResult('Created j-abcdef12 more text')).toBe('j-abcdef12');
	});

	it('returns null when result is undefined or empty', () => {
		expect(jobIdFromResult(undefined)).toBe(null);
		expect(jobIdFromResult('')).toBe(null);
	});

	it('returns null when isError is true', () => {
		expect(jobIdFromResult('Created j-1a2b3c4d test', true)).toBe(null);
	});

	it('returns null when result does not match the pattern', () => {
		expect(jobIdFromResult('Some other message')).toBe(null);
		expect(jobIdFromResult('Created invalid-id test')).toBe(null);
		expect(jobIdFromResult('Created j-123 test')).toBe(null);
	});

	it('handles edge cases with special characters', () => {
		expect(jobIdFromResult('Created j-00000000 ')).toBe('j-00000000');
		expect(jobIdFromResult('Created j-ffffffff ')).toBe('j-ffffffff');
	});
});

describe('approveCardState', () => {
	it('returns gone when job is null or undefined', () => {
		expect(approveCardState(null, true)).toBe('gone');
		expect(approveCardState(undefined, true)).toBe('gone');
		expect(approveCardState(null, false)).toBe('gone');
	});

	it('returns approved when job is approved', () => {
		expect(approveCardState({ approved: true }, true)).toBe('approved');
		expect(approveCardState({ approved: true }, false)).toBe('approved');
	});

	it('returns approve when job is not approved and hasDesktopBridge is true', () => {
		expect(approveCardState({ approved: false }, true)).toBe('approve');
	});

	it('returns desktop-only when job is not approved and hasDesktopBridge is false', () => {
		expect(approveCardState({ approved: false }, false)).toBe('desktop-only');
	});
});