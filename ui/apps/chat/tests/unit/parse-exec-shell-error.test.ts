import { parseExecShellCommandError } from '#lib/utils/parse-exec-shell-error.ts';
import { describe, expect, it } from 'vitest';

describe('parseExecShellCommandError', () => {
	it('returns undefined for undefined input', () => {
		expect(parseExecShellCommandError(undefined)).toBeUndefined();
	});

	it('returns undefined for empty string', () => {
		expect(parseExecShellCommandError('')).toBeUndefined();
	});

	it('returns undefined for plain-text stdout that does not start with {', () => {
		expect(parseExecShellCommandError('hello world')).toBeUndefined();
	});

	it('returns undefined for a JSON array', () => {
		expect(parseExecShellCommandError('[1,2,3]')).toBeUndefined();
	});

	it('returns undefined for a JSON object without an error field', () => {
		expect(parseExecShellCommandError('{"status":"ok"}')).toBeUndefined();
	});

	it('returns undefined for a JSON object where error is not a string', () => {
		expect(parseExecShellCommandError('{"error":42}')).toBeUndefined();
	});

	it('returns undefined for malformed JSON starting with {', () => {
		expect(parseExecShellCommandError('{broken json')).toBeUndefined();
	});

	it('returns the error string from a valid JSON object with error field', () => {
		expect(parseExecShellCommandError('{"error":"command not found"}')).toBe(
			'command not found'
		);
	});

	it('handles leading whitespace before the JSON object', () => {
		expect(parseExecShellCommandError('   {"error":"timeout"}')).toBe(
			'timeout'
		);
	});

	it('returns undefined when error field is null', () => {
		expect(parseExecShellCommandError('{"error":null}')).toBeUndefined();
	});
});
