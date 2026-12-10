import { executeGetDatetimeTool } from '#lib/utils/get-datetime.ts';
import { describe, expect, it } from 'vitest';

describe('executeGetDatetimeTool', () => {
	it('returns an object with content and isError fields', () => {
		const result = executeGetDatetimeTool();

		expect(result).toHaveProperty('content');
		expect(result).toHaveProperty('isError');
	});

	it('sets isError to false', () => {
		const result = executeGetDatetimeTool();

		expect(result.isError).toBe(false);
	});

	it('returns content as a valid JSON string', () => {
		const result = executeGetDatetimeTool();

		expect(() => JSON.parse(result.content)).not.toThrow();
	});

	it('includes a result field in the parsed content', () => {
		const result = executeGetDatetimeTool();
		const parsed = JSON.parse(result.content) as Record<string, unknown>;

		expect(parsed).toHaveProperty('result');
		expect(typeof parsed.result).toBe('string');
	});

	it('includes a timezone field matching the resolved system timezone', () => {
		const result = executeGetDatetimeTool();
		const parsed = JSON.parse(result.content) as Record<string, unknown>;
		const expectedTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

		expect(parsed.timezone).toBe(expectedTimezone);
	});

	it('result field is a non-empty ISO-like string', () => {
		const result = executeGetDatetimeTool();
		const parsed = JSON.parse(result.content) as Record<string, unknown>;
		const isoString = parsed.result as string;

		expect(isoString.length).toBeGreaterThan(0);
		expect(() => new Date(isoString)).not.toThrow();
		expect(new Date(isoString).toString()).not.toBe('Invalid Date');
	});

	it('produces a result timestamp close to the current time', () => {
		const before = Date.now();
		const result = executeGetDatetimeTool();
		const after = Date.now();

		const parsed = JSON.parse(result.content) as Record<string, unknown>;
		const resultTime = new Date(parsed.result as string).getTime();

		expect(resultTime).toBeGreaterThanOrEqual(before - 1000);
		expect(resultTime).toBeLessThanOrEqual(after + 1000);
	});
});
