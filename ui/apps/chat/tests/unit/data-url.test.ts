import { createBase64DataUrl } from '#lib/utils/data-url.ts';
import { describe, expect, it } from 'vitest';

describe('createBase64DataUrl', () => {
	it('creates a valid data URL with standard MIME type and base64 data', () => {
		const result = createBase64DataUrl('image/png', 'iVBORw0KGgo=');
		expect(result).toBe('data:image/png;base64,iVBORw0KGgo=');
	});

	it('handles empty MIME type', () => {
		const result = createBase64DataUrl('', 'abc123');
		expect(result).toBe('data:;base64,abc123');
	});

	it('handles empty base64 data', () => {
		const result = createBase64DataUrl('image/jpeg', '');
		expect(result).toBe('data:image/jpeg;base64,');
	});

	it('handles both empty', () => {
		const result = createBase64DataUrl('', '');
		expect(result).toBe('data:;base64,');
	});

	it('handles complex MIME types with parameters', () => {
		const result = createBase64DataUrl('text/html; charset=utf-8', 'PHR0TGw+');
		expect(result).toBe('data:text/html; charset=utf-8;base64,PHR0TGw+');
	});

	it('handles large base64 data', () => {
		const largeData = 'A'.repeat(10000);
		const result = createBase64DataUrl('application/octet-stream', largeData);
		expect(result).toBe(`data:application/octet-stream;base64,${largeData}`);
		expect(result.length).toBe(10000 + 'data:application/octet-stream;base64,'.length);
	});

	it('handles special characters in base64 data', () => {
		const specialData = 'abc+/123==';
		const result = createBase64DataUrl('audio/mp3', specialData);
		expect(result).toBe('data:audio/mp3;base64,abc+/123==');
	});

	it('handles MIME types with various formats', () => {
		expect(createBase64DataUrl('application/json', 'e30=')).toBe(
			'data:application/json;base64,e30='
		);
		expect(createBase64DataUrl('text/plain', 'SGVsbG8=')).toBe(
			'data:text/plain;base64,SGVsbG8='
		);
		expect(createBase64DataUrl('video/mp4', 'AAAA')).toBe('data:video/mp4;base64,AAAA');
	});
});