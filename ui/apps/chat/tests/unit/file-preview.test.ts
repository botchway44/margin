import { getFileTypeLabel } from '#lib/utils/file-preview.ts';
import { describe, expect, it } from 'vitest';

describe('getFileTypeLabel', () => {
	it('returns FILE for undefined input', () => {
		expect(getFileTypeLabel(undefined)).toBe('FILE');
	});

	it('returns FILE for empty string', () => {
		expect(getFileTypeLabel('')).toBe('FILE');
	});

	it('extracts label from MIME type', () => {
		expect(getFileTypeLabel('application/pdf')).toBe('PDF');
		expect(getFileTypeLabel('image/png')).toBe('PNG');
		expect(getFileTypeLabel('text/plain')).toBe('PLAIN');
	});

	it('handles MIME types with dots in subtype', () => {
		expect(getFileTypeLabel('application/vnd.ms-excel')).toBe('MS-EXCEL');
		expect(getFileTypeLabel('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('DOCUMENT');
	});

	it('extracts extension from file name', () => {
		expect(getFileTypeLabel('document.pdf')).toBe('PDF');
		expect(getFileTypeLabel('photo.jpg')).toBe('JPG');
		expect(getFileTypeLabel('archive.tar.gz')).toBe('GZ');
	});

	it('returns uppercase for plain strings (AttachmentType)', () => {
		expect(getFileTypeLabel('PDF')).toBe('PDF');
		expect(getFileTypeLabel('audio')).toBe('AUDIO');
		expect(getFileTypeLabel('video')).toBe('VIDEO');
	});

	it('handles file names with multiple dots', () => {
		expect(getFileTypeLabel('my.backup.file.txt')).toBe('TXT');
		expect(getFileTypeLabel('config.json.bak')).toBe('BAK');
	});

	it('handles edge cases with special characters', () => {
		expect(getFileTypeLabel('file.with-dash.ext')).toBe('EXT');
		expect(getFileTypeLabel('file_with_underscore.ext')).toBe('EXT');
	});
});