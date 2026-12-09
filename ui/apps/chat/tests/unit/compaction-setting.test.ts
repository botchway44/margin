import { AUTO_COMPACT_CHOICES, autoCompactChoice, autoCompactFraction, autoCompactUpdates, writeAutoCompact } from '#lib/utils/compaction-setting.ts';
import { describe, expect, it } from 'vitest';

describe('the auto-compact setting (one source: compactionAuto + compactionAutoAt)', () => {
	it('is on at 70% when nothing was chosen (how it always behaved)', () => {
		expect(autoCompactChoice({})).toBe(70);
		expect(autoCompactFraction({})).toBeCloseTo(0.7);
	});

	it('is Off when the switch is off, whatever the point was', () => {
		expect(autoCompactChoice({ compactionAuto: false, compactionAutoAt: '60' })).toBe('off');
		expect(autoCompactFraction({ compactionAuto: false })).toBeNull();
	});

	it('reads the chosen point, as a string or a number', () => {
		expect(autoCompactChoice({ compactionAuto: true, compactionAutoAt: '80' })).toBe(80);
		expect(autoCompactChoice({ compactionAutoAt: 60 })).toBe(60);
		expect(autoCompactFraction({ compactionAutoAt: '60' })).toBeCloseTo(0.6);
	});

	it('falls back to 70 for a value that is not one of the choices', () => {
		for (const bad of ['', 'abc', '95', '5', NaN, null, undefined, {}]) expect(autoCompactChoice({ compactionAutoAt: bad })).toBe(70);
	});

	it('offers 60, 70, 80 and Off', () => {
		expect(AUTO_COMPACT_CHOICES).toEqual([60, 70, 80]);
	});

	it('writes Off as the switch only, and keeps the remembered point', () => {
		expect(autoCompactUpdates('off', { compactionAuto: true, compactionAutoAt: '80' })).toEqual([['compactionAuto', false]]);
	});

	it('writes a point as the point, and switches on only when it was off', () => {
		expect(autoCompactUpdates(60, { compactionAuto: true, compactionAutoAt: '70' })).toEqual([['compactionAutoAt', '60']]);
		expect(autoCompactUpdates(60, { compactionAuto: false })).toEqual([
			['compactionAutoAt', '60'],
			['compactionAuto', true]
		]);
	});

	it('writes nothing when the choice is already the one in force', () => {
		expect(autoCompactUpdates(70, {})).toEqual([]);
		expect(autoCompactUpdates('off', { compactionAuto: false })).toEqual([]);
	});
});

describe('writeAutoCompact: the two keys are never half changed', () => {
	it('writes both keys in order when they are kept', async () => {
		const written: string[] = [];
		const ok = await writeAutoCompact(60, { compactionAuto: false }, async (key) => (written.push(key), true));

		expect(ok).toBe(true);
		expect(written).toEqual(['compactionAutoAt', 'compactionAuto']);
	});

	it('does not write the second key when the first was not kept', async () => {
		const written: string[] = [];
		const ok = await writeAutoCompact(60, { compactionAuto: false }, async (key) => (written.push(key), false));

		expect(ok).toBe(false);
		expect(written).toEqual(['compactionAutoAt']);
	});
});
