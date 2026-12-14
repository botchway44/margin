import { ROUTES } from '#lib/constants/routes.constants.ts';
import { findShortcut } from '#lib/constants/shortcut-registry.ts';
import { SIDEBAR_ACTIONS_ITEMS, SIDEBAR_FOOTER_ITEMS } from '#lib/constants/ui.constants.ts';
import { SidebarAction } from '#lib/enums/ui.enums.ts';
import {
	DELETE_ACTIVE_WORDS,
	DELETE_NEXT_WORDS,
	deleteConfirmWords,
	deletedWords,
	extrasWords,
	fitWords,
	foundModelNotice,
	isActive,
	modelLine,
	parseInstalledModels,
	sizeText
} from '#lib/utils/models-installed.ts';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The Models screen (docs/plans/change-model.md S3): its words, its rules for Delete, its place in the app, and that the router-only flags are gone. */
const ROOT = join(import.meta.dirname, '../..');

/** shaped like GET /api/models of the store: the owner's own Qwen4 (found, with its drafter), a two-part catalog model with vision, and a file the person chose themselves */
const REAL = {
	active: { chosen: false, drafter: 'mtp-Qwen4-35B-A3B.gguf', id: 'qwen4-35b-a3b', model: 'qwen4-35b-a3b.gguf', vision: null },
	installed: [
		{ band: 'tight', bytes: 32_900_000_000, drafter: { bytes: 800_000_000, name: 'mtp-Qwen4-35B-A3B.gguf', verified: false }, files: ['qwen4-35b-a3b.gguf'], id: 'qwen4-35b-a3b', label: 'Qwen4 35B A3B', source: 'found', verified: false },
		{ band: 'good', bytes: 8_100_000_000, files: ['gemma-4-12b-00001-of-00002.gguf', 'gemma-4-12b-00002-of-00002.gguf'], id: 'gemma-4-12b', label: 'Gemma 4 12B', source: 'catalog', verified: true, vision: { bytes: 600_000_000, name: 'mmproj-gemma-4-12b.gguf', sha256: 'a'.repeat(64), verified: true } },
		{ band: null, bytes: 2_500_000_000, files: ['my-tiny.gguf'], id: 'my-tiny', label: 'my-tiny', source: 'own', verified: false }
	],
	summary: { file: 'gemma-4-E4B.gguf', present: true },
	switch: null
};

describe('reading the store answer', () => {
	const data = parseInstalledModels(REAL);

	it('reads every entry with its size, band, source and what it brings', () => {
		expect(data?.installed.map((m) => m.id)).toEqual(['qwen4-35b-a3b', 'gemma-4-12b', 'my-tiny']);
		expect(data?.installed[0]).toMatchObject({ band: 'tight', hasDrafter: true, hasVision: false, source: 'found' });
		expect(data?.installed[1]).toMatchObject({ band: 'good', hasDrafter: false, hasVision: true, source: 'catalog' });
		expect(data?.installed[1].files).toHaveLength(2);
		expect(data?.installed[2].band).toBeNull();
		expect(data?.installed.map((m) => m.verified)).toEqual(REAL.installed.map((m) => 'verified' in m && m.verified === true));
		expect(data?.summary).toEqual({ file: 'gemma-4-E4B.gguf', present: true });
	});

	it('drops an entry it cannot read whole, never half of it', () => {
		const damaged = parseInstalledModels({ installed: [REAL.installed[0], { id: 'x', label: 'x', source: 'cloud', files: ['x.gguf'] }, { id: 'y', label: 'y', source: 'own', files: [] }] });

		expect(damaged?.installed.map((m) => m.id)).toEqual(['qwen4-35b-a3b']);
	});

	it('is null for an answer that is not a model list (an older store)', () => {
		expect(parseInstalledModels(null)).toBeNull();
		expect(parseInstalledModels({ error: 'no such page' })).toBeNull();
	});

	it('knows which one is in use', () => {
		expect(data?.installed.map((m) => isActive(m, data.active))).toEqual([true, false, false]);
		expect(data?.installed.map((m) => isActive(m, null))).toEqual([false, false, false]);
	});
});

describe('the words on the rows', () => {
	const [qwen, gemma, own] = parseInstalledModels(REAL)?.installed ?? [];

	it('gives one short line: size, how it fits this Mac, where it came from', () => {
		expect(modelLine(qwen)).toBe('32.9 GB · Tight: replies may be slow · Found on this Mac');
		expect(modelLine(gemma)).toBe('8.1 GB · Fits this Mac');
		expect(modelLine(own)).toBe('2.5 GB · Your own file');
	});

	it('counts sizes in decimal bytes the way the catalog does', () => {
		expect(sizeText(32_900_000_000)).toBe('32.9 GB');
		expect(sizeText(850_000_000)).toBe('850 MB');
		expect(fitWords('too-big')).toBe('Needs more memory than this Mac has');
		expect(fitWords(null)).toBe('');
	});

	it('names what a model brings besides chat', () => {
		expect(extrasWords(qwen)).toEqual(['Faster replies (has a drafter)']);
		expect(extrasWords(gemma)).toEqual(['Can read pictures']);
		expect(extrasWords(own)).toEqual([]);
	});
});

describe('Delete says what it does', () => {
	const [qwen, gemma] = parseInstalledModels(REAL)?.installed ?? [];

	it('gives disk space back for a downloaded model, and keeps your own file where it is', () => {
		expect(deleteConfirmWords(gemma)).toContain('frees 8.1 GB');
		expect(deleteConfirmWords(qwen)).toMatch(/keeps your file where it is/);
		expect(deleteConfirmWords(qwen)).toMatch(/Nothing is deleted from your disk/);
	});

	it('says what a delete did: space freed for a downloaded model, "your file stays" for your own (never "Freed 0 B")', () => {
		expect(deletedWords(gemma, 8_100_000_000)).toBe('Deleted Gemma 4 12B. Freed 8.1 GB.');
		expect(deletedWords(qwen, 0)).toBe('Deleted Qwen4 35B A3B. Your file stays where it is.');
		expect(deletedWords(gemma, 0)).toMatch(/Your file stays where it is/);
	});

	it('knows the model server.env will start next (the store says `next`), and says why Delete is off', () => {
		const parsed = parseInstalledModels({ active: null, installed: [{ id: 'a', label: 'A', source: 'catalog', files: ['a.gguf'], bytes: 1, next: true }, { id: 'b', label: 'B', source: 'catalog', files: ['b.gguf'], bytes: 1 }], summary: null });
		expect(parsed?.installed.map((m) => m.next)).toEqual([true, false]);
		expect(DELETE_NEXT_WORDS).toBe('Margin will start this model the next time it opens. Choose another model first.');
	});

	it('tells why the model in use cannot go, in one sentence a person can act on', () => {
		expect(DELETE_ACTIVE_WORDS).toBe('This is the model Margin is using. Switch to another one first.');
	});
});

describe('the notice for a model nobody chose', () => {
	it('names a model Margin found by itself, and stays quiet for one the person chose', () => {
		expect(foundModelNotice(parseInstalledModels(REAL))).toEqual({ label: 'Qwen4 35B A3B' });
		expect(foundModelNotice(parseInstalledModels({ ...REAL, active: { ...REAL.active, chosen: true } }))).toBeNull();
		expect(foundModelNotice(parseInstalledModels({ ...REAL, active: { chosen: false, id: 'gemma-4-12b', model: 'gemma-4-12b-00001-of-00002.gguf' } }))).toBeNull();
		expect(foundModelNotice(parseInstalledModels({ ...REAL, active: null }))).toBeNull();
		expect(foundModelNotice(null)).toBeNull();
	});
});

describe('where Models is in the app', () => {
	it('is always in the sidebar, right after Systems, with its shortcut', () => {
		const actions = SIDEBAR_ACTIONS_ITEMS.map((item) => item.action);
		const at = actions.indexOf(SidebarAction.SYSTEMS);

		expect(actions[at + 1]).toBe(SidebarAction.MANAGE_MODELS);
		expect(SIDEBAR_ACTIONS_ITEMS[at + 1].tooltip).toBe('Models');
		expect(SIDEBAR_FOOTER_ITEMS.map((item) => item.action)).not.toContain(SidebarAction.MANAGE_MODELS);
		expect(findShortcut('open-models').destination).toBe(SidebarAction.MANAGE_MODELS);
		expect(findShortcut('open-models').keys).toEqual(['shift', 'cmd', 'm']);
	});

	it('has its pages as real route files', () => {
		for (const route of [ROUTES.MODELS, ROUTES.MODEL]) {
			expect(statSync(join(ROOT, 'src/routes', route, '+page.svelte')).isFile(), route).toBe(true);
			expect(statSync(join(ROOT, 'src/routes', route, '+page.ts')).isFile(), route).toBe(true);
		}
	});
});

function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);

		if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sources(path);

		return /\.(svelte|ts)$/.test(path) ? [path] : [];
	});
}

describe('the router-only screens and their flags are gone', () => {
	const files = sources(join(ROOT, 'src'));

	it('no source reads the two removed settings, the Discover dialog or the Models manager', () => {
		for (const file of files) {
			const text = readFileSync(file, 'utf8');

			expect(text, file).not.toMatch(/showModelsManager|enableDiscoverModels|SHOW_MODELS_MANAGER|ENABLE_DISCOVER_MODELS|DialogDiscoverModels|ModelsManager|isDiscoverEnabled|openModelsDiscover|modelsDiscoverStore/);
		}
	});

	it('the settings registry has no field for them', () => {
		const text = readFileSync(join(ROOT, 'src/lib/constants/settings.constants.ts'), 'utf8');

		expect(text).not.toMatch(/Discover Models|Show Models/);
	});

	it('the model button opens Models and is a real button', () => {
		const text = readFileSync(join(ROOT, 'src/lib/components/app/models/ModelsSelector/ModelsSelector.svelte'), 'utf8');

		expect(text).toMatch(/<button/);
		expect(text).toMatch(/goto\(resolve\(ROUTES\.MODELS\)\)/);
		expect(text).not.toMatch(/tabindex=\{-1\}|cursor-default/);
	});

	it('the Models screens keep the design rules: no accordion, no "Loading...", the shared row and gate', () => {
		const dir = join(ROOT, 'src/lib/components/app/models/installed');

		for (const name of readdirSync(dir)) {
			const text = readFileSync(join(dir, name), 'utf8');

			expect(text, name).not.toMatch(/accordion|collapsible|<details|aria-expanded|Loading\.\.\./i);
		}

		expect(readFileSync(join(dir, 'ModelsList.svelte'), 'utf8')).toMatch(/HomeRow[\s\S]*Loadable/);
		expect(readFileSync(join(dir, 'ModelDetail.svelte'), 'utf8')).toMatch(/createLoadGate/);
	});

	it('Use this model is on the model page, and only as the real switch button (it asks the app; no button that does nothing)', () => {
		const detail = readFileSync(join(ROOT, 'src/lib/components/app/models/installed/ModelDetail.svelte'), 'utf8');
		const button = readFileSync(join(ROOT, 'src/lib/components/app/models/switch/UseModelButton.svelte'), 'utf8');

		expect(detail).toMatch(/<UseModelButton /);
		expect(button).toMatch(/verb="Use this model"/);
		expect(button).toMatch(/switchModel\(id\)/);
	});
});
