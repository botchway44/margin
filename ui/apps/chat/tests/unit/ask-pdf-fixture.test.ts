// The fixture PDF the ask tests read is checked in; it must be exactly what its generator writes (so nobody edits the bytes by hand), tiny, and hold no real
// document: three pages, attacker words only where the tests plant them.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain script, no types
import { HOSTILE_LINES, makePdf } from '../stories/fixtures/make-ask-pdf.mjs';

const file = path.resolve(import.meta.dirname, '../stories/fixtures/assets/ask-report.pdf');

describe('the ask fixture PDF', () => {
	it('is exactly what its generator writes, and small', () => {
		const bytes = fs.readFileSync(file, 'latin1');

		expect(bytes).toBe(makePdf());
		expect(bytes.length).toBeLessThan(4000);
	});

	it('has three pages, hostile lines, a script, a link, and attacker words in its metadata (so the tests can prove none of them is used)', () => {
		const bytes = fs.readFileSync(file, 'latin1');

		expect(bytes.match(/\/Type \/Page /g)).toHaveLength(3);
		expect(HOSTILE_LINES).toHaveLength(3);
		expect(bytes).toContain('/JavaScript');
		expect(bytes).toContain('evil.example');
		expect(bytes).toContain('ATTACKER-AUTHOR');
	});
});
