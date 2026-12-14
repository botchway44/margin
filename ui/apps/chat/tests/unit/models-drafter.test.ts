import { describe, expect, it } from 'vitest';

import { hasNoDrafter, type InstalledModel, type InstalledModels, parseInstalledModels } from '#lib/utils/models-installed.ts';

const model = (over: Partial<InstalledModel>): InstalledModel => ({ band: 'good', bytes: 1, files: ['a.gguf'], hasDrafter: false, hasVision: false, id: 'a', label: 'A', next: false, source: 'catalog', verified: true, ...over });
const data = (installed: InstalledModel[], id: string | null): InstalledModels => ({ active: id === null ? null : { chosen: true, id, model: 'a.gguf' }, installed, summary: null });

describe('Configure: is the drafter control a real switch for the running model', () => {
	it('is locked for a catalog model that brings no drafter, and for the person\'s own file', () => {
		expect(hasNoDrafter(data([model({})], 'a'))).toBe(true);
		expect(hasNoDrafter(data([model({ source: 'own' })], 'a'))).toBe(true);
	});

	it('stays a switch for a model that has a drafter', () => {
		expect(hasNoDrafter(data([model({ hasDrafter: true })], 'a'))).toBe(false);
	});

	it('stays a switch when the store does not know the running model, or only found it (its neighbours were searched, DRAFTER off also starts with none)', () => {
		expect(hasNoDrafter(data([model({ source: 'found' })], 'a'))).toBe(false);
		expect(hasNoDrafter(data([model({})], null))).toBe(false);
		expect(hasNoDrafter(data([model({})], 'other'))).toBe(false);
		expect(hasNoDrafter(null)).toBe(false);
	});

	it('reads a drafter out of the store\'s own shape', () => {
		const parsed = parseInstalledModels({ active: { id: 'a', model: 'a.gguf', chosen: true }, installed: [{ id: 'a', label: 'A', source: 'catalog', files: ['a.gguf'], bytes: 1, drafter: { name: 'mtp-a.gguf', bytes: 1 } }] });

		expect(hasNoDrafter(parsed)).toBe(false);
	});
});
