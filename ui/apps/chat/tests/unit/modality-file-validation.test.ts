import {
	isFileTypeSupportedByModel,
	filterFilesByModalities,
	generateModalityErrorMessage,
} from '#lib/utils/modality-file-validation.ts';
import { describe, expect, it } from 'vitest';

describe('isFileTypeSupportedByModel', () => {
	it('returns true for text files regardless of capabilities', () => {
		const capabilities = { hasVision: false, hasAudio: false, hasVideo: false };

		expect(isFileTypeSupportedByModel('doc.txt', 'text/plain', capabilities)).toBe(true);
	});

	it('returns true for PDFs regardless of capabilities', () => {
		const capabilities = { hasVision: false, hasAudio: false, hasVideo: false };

		expect(isFileTypeSupportedByModel('doc.pdf', 'application/pdf', capabilities)).toBe(true);
	});

	it('returns true for images when model has vision support', () => {
		const capabilities = { hasVision: true, hasAudio: false, hasVideo: false };

		expect(isFileTypeSupportedByModel('photo.png', 'image/png', capabilities)).toBe(true);
	});

	it('returns false for images when model lacks vision support', () => {
		const capabilities = { hasVision: false, hasAudio: false, hasVideo: false };

		expect(isFileTypeSupportedByModel('photo.png', 'image/png', capabilities)).toBe(false);
	});

	it('returns true when mimeType is undefined (unknown type fallback)', () => {
		const capabilities = { hasVision: false, hasAudio: false, hasVideo: false };

		expect(isFileTypeSupportedByModel('unknown.xyz', undefined, capabilities)).toBe(true);
	});
});

describe('filterFilesByModalities', () => {
	it('returns all files as supported when capabilities cover all modalities', () => {
		const capabilities = { hasVision: true, hasAudio: true, hasVideo: true };
		const files = [
			new File(['hello'], 'doc.txt', { type: 'text/plain' }),
			new File([''], 'photo.jpg', { type: 'image/jpeg' }),
			new File([''], 'clip.mp4', { type: 'video/mp4' }),
		];

		const result = filterFilesByModalities(files, capabilities);

		expect(result.supportedFiles).toHaveLength(3);
		expect(result.unsupportedFiles).toHaveLength(0);
		expect(result.modalityReasons).toEqual({});
	});

	it('moves image files to unsupported when vision is not available', () => {
		const capabilities = { hasVision: false, hasAudio: false, hasVideo: false };
		const files = [
			new File(['hello'], 'doc.txt', { type: 'text/plain' }),
			new File([''], 'photo.jpg', { type: 'image/jpeg' }),
		];

		const result = filterFilesByModalities(files, capabilities);

		expect(result.supportedFiles).toHaveLength(1);
		expect(result.unsupportedFiles).toHaveLength(1);
		expect(result.unsupportedFiles[0].name).toBe('photo.jpg');
		expect(result.modalityReasons['photo.jpg']).toBe('Images require a vision-capable model');
	});

	it('returns empty arrays for empty input', () => {
		const capabilities = { hasVision: false, hasAudio: false, hasVideo: false };

		const result = filterFilesByModalities([], capabilities);

		expect(result.supportedFiles).toHaveLength(0);
		expect(result.unsupportedFiles).toHaveLength(0);
		expect(result.modalityReasons).toEqual({});
	});
});

describe('generateModalityErrorMessage', () => {
	it('returns empty string when there are no unsupported files', () => {
		const capabilities = { hasVision: false, hasAudio: false, hasVideo: false };

		expect(generateModalityErrorMessage([], {}, capabilities)).toBe('');
	});

	it('generates a single-file error message with reason', () => {
		const capabilities = { hasVision: false, hasAudio: false, hasVideo: false };
		const file = new File([''], 'photo.jpg', { type: 'image/jpeg' });
		const reasons = { 'photo.jpg': 'Images require a vision-capable model' };

		const msg = generateModalityErrorMessage([file], reasons, capabilities);

		expect(msg).toContain('The file "photo.jpg" cannot be uploaded');
		expect(msg).toContain('Images require a vision-capable model');
		expect(msg).toContain('This model supports: text files, PDFs');
	});

	it('generates a multi-file error message listing all file names', () => {
		const capabilities = { hasVision: true, hasAudio: false, hasVideo: false };
		const files = [
			new File([''], 'a.png', { type: 'image/png' }),
			new File([''], 'b.mp3', { type: 'audio/mpeg' }),
		];
		const reasons = {
			'a.png': 'Images require a vision-capable model',
			'b.mp3': 'Audio files require an audio-capable model',
		};

		const msg = generateModalityErrorMessage(files, reasons, capabilities);

		expect(msg).toContain('a.png, b.mp3');
		expect(msg).toContain('This model supports: text files, PDFs, images');
	});
});
