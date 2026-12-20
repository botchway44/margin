import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { modelSubtitle, runningModelName, type InstalledModel, type InstalledModels } from '../../src/lib/utils/models-installed';

function entry(id: string, label: string): InstalledModel {
	return { band: 'good', bytes: 1, files: [`${id}.gguf`], hasDrafter: false, hasVision: false, id, label, next: false, source: 'catalog', verified: true };
}

function data(activeId: string | null, activeFile: string, installed: InstalledModel[]): InstalledModels {
	return { active: { chosen: true, id: activeId, model: activeFile }, installed, summary: null };
}

describe('the running model\'s name', () => {
	it('uses the label of the active manifest entry', () => {
		expect(runningModelName(data('muse', 'x.gguf', [entry('muse', 'Muse Glimmer 30B')]))).toBe('Muse Glimmer 30B');
	});

	it('picks the active entry, not the first one', () => {
		const name = runningModelName(data('muse', 'x.gguf', [entry('qwen', 'Qwen 3.5 35B'), entry('muse', 'Muse Glimmer 30B')]));

		expect(name).toBe('Muse Glimmer 30B');
		expect(name).not.toContain('Qwen');
	});

	it('falls back to the file name stem when the manifest does not list the model', () => {
		expect(runningModelName(data(null, '/models/Muse-Glimmer-30B-Q8_0.gguf', []))).toBe('Muse-Glimmer-30B-Q8_0');
		expect(runningModelName(data(null, 'Qwen3-35B-Q4_K_M-00001-of-00003.gguf', []))).toBe('Qwen3-35B-Q4_K_M');
	});

	it('says Chat model when nothing is known', () => {
		expect(runningModelName(null)).toBe('Chat model');
		expect(runningModelName({ active: null, installed: [], summary: null })).toBe('Chat model');
	});

	it('builds the subtitle with the same separators as before', () => {
		expect(modelSubtitle('Muse Glimmer 30B', 131072, 'q8_0')).toBe('Muse Glimmer 30B · 128K context · KV q8_0 · :8123');
	});
});

describe('the Systems panel', () => {
	it('names no fixed model', () => {
		const panel = readFileSync(new URL('../../src/lib/components/app/systems/SystemsPanel.svelte', import.meta.url), 'utf8');

		expect(panel).not.toContain('Qwen ·');
		expect(panel).not.toContain('Qwen on');
	});
});
