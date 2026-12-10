import { validateApiKey } from '#lib/utils/api-key-validation.ts';
import { describe, expect, it } from 'vitest';

describe('validateApiKey', () => {
	it('returns early when not in browser environment', async () => {
		// In Node.js test environment, browser is false, so function should return early
		const mockFetch = async (): Promise<Response> => {
			throw new Error('Fetch should not be called in non-browser environment');
		};

		// Should not throw and should return undefined
		const result = await validateApiKey(mockFetch);
		expect(result).toBeUndefined();
	});

	it('has correct function signature', () => {
		expect(typeof validateApiKey).toBe('function');
		expect(validateApiKey.length).toBe(1); // expects one parameter (fetch)
	});

	it('returns a Promise', () => {
		const mockFetch = async (): Promise<Response> => new Response();
		const result = validateApiKey(mockFetch);
		expect(result).toBeInstanceOf(Promise);
	});

	it('handles fetch function parameter correctly', async () => {
		// Test that the function accepts a fetch function parameter
		const customFetch = async (url: string | URL | Request): Promise<Response> => {
			return new Response('OK', { status: 200 });
		};

		// Should not throw in non-browser environment
		const result = await validateApiKey(customFetch);
		expect(result).toBeUndefined();
	});

	it('handles fetch function that throws', async () => {
		const throwingFetch = async (): Promise<Response> => {
			throw new Error('Network error');
		};

		// Should not throw in non-browser environment
		const result = await validateApiKey(throwingFetch);
		expect(result).toBeUndefined();
	});
});