import {
	isValidModelName,
	modelRecord,
	nextModelRecord,
	normalizeModelName
} from '#lib/utils/model-names.ts';
import { describe, expect, it } from 'vitest';

describe('normalizeModelName', () => {
	it('preserves Hugging Face org/model format (single slash)', () => {
		// Single slash is treated as Hugging Face format and preserved
		expect(normalizeModelName('meta-llama/Llama-3.1-8B')).toBe('meta-llama/Llama-3.1-8B');
		expect(normalizeModelName('models/model-name-1')).toBe('models/model-name-1');
	});

	it('extracts filename from multi-segment paths', () => {
		// Multiple slashes -> extract just the filename
		expect(normalizeModelName('path/to/model/model-name-2')).toBe('model-name-2');
		expect(normalizeModelName('/absolute/path/to/model')).toBe('model');
	});

	it('extracts filename from backslash paths', () => {
		expect(normalizeModelName('C\\Models\\model-name-1')).toBe('model-name-1');
		expect(normalizeModelName('path\\to\\model\\model-name-2')).toBe('model-name-2');
	});

	it('handles mixed path separators', () => {
		expect(normalizeModelName('path/to\\model/model-name-2')).toBe('model-name-2');
	});

	it('returns simple names as-is', () => {
		expect(normalizeModelName('simple-model')).toBe('simple-model');
		expect(normalizeModelName('model-name-2')).toBe('model-name-2');
	});

	it('trims whitespace', () => {
		expect(normalizeModelName('  model-name  ')).toBe('model-name');
	});

	it('returns empty string for empty input', () => {
		expect(normalizeModelName('')).toBe('');
		expect(normalizeModelName('   ')).toBe('');
	});
});

describe('isValidModelName', () => {
	it('returns true for valid names', () => {
		expect(isValidModelName('model')).toBe(true);
		expect(isValidModelName('path/to/model.bin')).toBe(true);
	});

	it('returns false for empty values', () => {
		expect(isValidModelName('')).toBe(false);
		expect(isValidModelName('   ')).toBe(false);
	});
});

describe('modelRecord', () => {
	it('keeps the short name and the exact string the server reported', () => {
		const path = '/models/org/Alpha-GGUF/Alpha-Q4_K_M-00001-of-00003.gguf';

		expect(modelRecord(path)).toEqual({
			model: 'Alpha-Q4_K_M-00001-of-00003.gguf',
			modelPath: path
		});
		expect(modelRecord('  org/model  ')).toEqual({ model: 'org/model', modelPath: 'org/model' });
	});

	it('records nothing when the server named no model', () => {
		expect(modelRecord(undefined)).toBeNull();
		expect(modelRecord(null)).toBeNull();
		expect(modelRecord('   ')).toBeNull();
	});
});

describe('nextModelRecord', () => {
	const path = '/models/org/Alpha-GGUF/Alpha-Q4.gguf';
	const current = { model: 'Alpha-Q4.gguf', modelPath: path };

	it('is null when the short name and the path are both unchanged', () => {
		expect(nextModelRecord(path, current)).toBeNull();
	});

	it('returns the record when the same short name arrives with a different path', () => {
		const other = '/other/dir/Alpha-Q4.gguf';

		expect(nextModelRecord(other, current)).toEqual({ model: 'Alpha-Q4.gguf', modelPath: other });
	});

	it('returns the record when nothing is recorded yet', () => {
		expect(nextModelRecord(path, { model: null, modelPath: null })).toEqual(current);
	});

	it('is null when the server named no model', () => {
		expect(nextModelRecord(null, current)).toBeNull();
		expect(nextModelRecord(undefined, current)).toBeNull();
		expect(nextModelRecord('   ', current)).toBeNull();
	});
});
