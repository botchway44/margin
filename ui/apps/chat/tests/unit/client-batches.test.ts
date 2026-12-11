import { describe, expect, it } from 'vitest';
import { splitIntoBatches, listClientTests } from '../../scripts/client-batches.mjs';

// Helper to generate test file names
function generateFiles(count: number): string[] {
	return Array.from({ length: count }, (_, i) => `file${i}.test.ts`);
}

describe('splitIntoBatches', () => {
	it('returns empty array for empty input', () => {
		expect(splitIntoBatches([])).toEqual([]);
	});

	it('returns single batch for 1 file', () => {
		const files = ['a.test.ts'];
		expect(splitIntoBatches(files)).toEqual([['a.test.ts']]);
	});

	it('returns single batch for 20 files', () => {
		const files = generateFiles(20);
		const batches = splitIntoBatches(files);
		expect(batches).toHaveLength(1);
		expect(batches[0]).toHaveLength(20);
	});

	it('returns two batches for 21 files', () => {
		const files = generateFiles(21);
		const batches = splitIntoBatches(files);
		expect(batches).toHaveLength(2);
		expect(batches[0]).toHaveLength(20);
		expect(batches[1]).toHaveLength(1);
	});

	it('returns correct batches for 87 files', () => {
		const files = generateFiles(87);
		const batches = splitIntoBatches(files);
		expect(batches).toHaveLength(5);
		expect(batches[0]).toHaveLength(20);
		expect(batches[1]).toHaveLength(20);
		expect(batches[2]).toHaveLength(20);
		expect(batches[3]).toHaveLength(20);
		expect(batches[4]).toHaveLength(7);
	});

	it('throws for size 0', () => {
		expect(() => splitIntoBatches(['a.test.ts'], 0)).toThrow();
	});

	it('maintains stable sorted order', () => {
		const files = ['c.test.ts', 'a.test.ts', 'b.test.ts'];
		const batches = splitIntoBatches(files);
		const flattened = batches.flat();
		expect(flattened).toEqual(['a.test.ts', 'b.test.ts', 'c.test.ts']);
	});

	it('every file appears exactly once', () => {
		const files = generateFiles(87);
		const batches = splitIntoBatches(files);
		const flattened = batches.flat();
		expect(flattened).toHaveLength(87);
		expect(new Set(flattened).size).toBe(87);
	});
});

describe('listClientTests', () => {
	it('returns 87 or more files', () => {
		const files = listClientTests('tests/client');
		expect(files.length).toBeGreaterThanOrEqual(87);
	});

	it('every path ends with .test.ts or .spec.ts', () => {
		const files = listClientTests('tests/client');
		for (const file of files) {
			expect(file.endsWith('.test.ts') || file.endsWith('.spec.ts')).toBe(true);
		}
	});
});

describe('batch listing logic', () => {
	it('correctly accesses batch elements in loop', () => {
		const files = generateFiles(25);
		const batches = splitIntoBatches(files, 10);
		const output = [];
		
		// This simulates the fixed loop logic
		for (let i = 0; i < batches.length; i++) {
			const batch = batches[i];
			output.push(batch.join(' '));
		}
		
		// the files are sorted as text (file0, file1, file10 ... file19, file2, file20 ...), so the batches are exact slices of that order
		const sorted = [...files].sort();
		expect(output).toHaveLength(3);
		expect(output[0]).toBe(sorted.slice(0, 10).join(' '));
		expect(output[1]).toBe(sorted.slice(10, 20).join(' '));
		expect(output[2]).toBe(sorted.slice(20).join(' '));
	});
});

describe('script exports', () => {
	it('exports splitIntoBatches and listClientTests as functions', () => {
		expect(typeof splitIntoBatches).toBe('function');
		expect(typeof listClientTests).toBe('function');
	});
});