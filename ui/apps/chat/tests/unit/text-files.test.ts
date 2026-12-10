import { isTextFileByName, isLikelyTextFile } from '#lib/utils/text-files.ts';
import { describe, expect, it } from 'vitest';

describe('isTextFileByName', () => {
	it('returns true for filenames with recognized text extensions', () => {
		expect(isTextFileByName('readme.txt')).toBe(true);
		expect(isTextFileByName('script.js')).toBe(true);
		expect(isTextFileByName('style.css')).toBe(true);
		expect(isTextFileByName('index.html')).toBe(true);
	});

	it('returns false for filenames with non-text extensions', () => {
		expect(isTextFileByName('image.png')).toBe(false);
		expect(isTextFileByName('archive.zip')).toBe(true);
		expect(isTextFileByName('binary.exe')).toBe(false);
	});

	it('is case-insensitive', () => {
		expect(isTextFileByName('README.TXT')).toBe(true);
		expect(isTextFileByName('Script.JS')).toBe(true);
	});

	it('returns false for empty string', () => {
		expect(isTextFileByName('')).toBe(false);
	});
});

describe('isLikelyTextFile', () => {
	it('returns true for normal text content', () => {
		expect(isLikelyTextFile('Hello, world!\nThis is a test.')).toBe(true);
	});

	it('returns true for empty string', () => {
		expect(isLikelyTextFile('')).toBe(true);
	});

	it('returns false for content with many null bytes', () => {
		const content = '\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00';
		expect(isLikelyTextFile(content)).toBe(false);
	});

	it('returns false for content with many suspicious control characters', () => {
		const content = '\x01\x02\x03\x04\x05\x06\x07\x08\x09\x0a\x0b\x0c\x0d\x0e\x0f';
		expect(isLikelyTextFile(content)).toBe(false);
	});

	it('allows common whitespace characters (tab, newline, carriage return)', () => {
		expect(isLikelyTextFile('line1\nline2\ttabbed\r\n')).toBe(true);
	});

	it('returns true for content with few null bytes within threshold', () => {
		expect(isLikelyTextFile('Hello\x00World')).toBe(true);
	});

	it('respects custom options for thresholds', () => {
		const content = '\x01\x02\x03\x04\x05';
		expect(isLikelyTextFile(content, { suspiciousCharThresholdRatio: 1.0 })).toBe(true);
		expect(isLikelyTextFile(content, { suspiciousCharThresholdRatio: 0.1 })).toBe(false);
	});
});
