// The Files view's folder is kept per chat (docs/plans/files-browser.md, decision 5): chat A in a folder and chat B at the top stay that way when the panel goes back
// and forth between them, and after a restart (the record is read from the settings file again). Going back to the top keeps nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Store = (typeof import('#lib/stores/side-panel.svelte.ts'))['sidePanel'];
type Storage = (typeof import('#lib/services/app-storage.ts'))['appStorage'];

let appStorage: Storage;

async function fresh(seed?: Record<string, string>): Promise<Store> {
	vi.resetModules();
	appStorage = (await import('#lib/services/app-storage.ts')).appStorage;
	appStorage.resetForTests();

	for (const [k, v] of Object.entries(seed ?? {})) appStorage.setItem(k, v);

	return (await import('#lib/stores/side-panel.svelte.ts')).sidePanel;
}

describe("the Files view's folder", () => {
	beforeEach(() => vi.stubGlobal('window', { addEventListener: () => undefined, innerWidth: 1440 }));
	afterEach(() => vi.unstubAllGlobals());

	it('is kept for each chat, not for the panel', async () => {
		const panel = await fresh();

		panel.showingChat('A');
		panel.show('files');
		panel.setFolder('work/charts');
		panel.showingChat('B');
		panel.show('files');

		expect(panel.folder).toBeNull(); // B was never in a folder

		panel.setFolder('work/data');
		panel.showingChat('A');

		expect(panel.folder).toBe('work/charts');

		panel.showingChat('B');

		expect(panel.folder).toBe('work/data');
	});

	it('is kept when the Files view is not in the strip (the panel was opened straight onto a file)', async () => {
		const panel = await fresh();

		panel.showingChat('A');
		panel.show('files', '/work/a.pdf');
		panel.setFolder('work/charts');
		expect(panel.items.some((i) => i.kind === 'view')).toBe(false);

		const kept = appStorage.getItem('Margin.panelByChat') ?? '';
		const again = await fresh({ 'Margin.panelByChat': kept });

		again.showingChat('A');
		expect(again.folder).toBe('work/charts');
		again.showingChat('B');
		expect(again.folder).toBeNull();
	});

	it('survives a restart, and the top is kept as nothing', async () => {
		const panel = await fresh();

		panel.showingChat('A');
		panel.show('files');
		panel.setFolder('work/charts');

		const kept = appStorage.getItem('Margin.panelByChat') ?? '';
		const again = await fresh({ 'Margin.panelByChat': kept });

		again.showingChat('A');
		expect(again.folder).toBe('work/charts');

		again.setFolder(null);
		expect(again.folder).toBeNull();
		expect(JSON.parse(appStorage.getItem('Margin.panelByChat') ?? '{}').chats[0].folder).toBeUndefined(); // the top is kept as nothing
	});
});

describe("the Files view's attached folder", () => {
	beforeEach(() => vi.stubGlobal('window', { addEventListener: () => undefined, innerWidth: 1440 }));
	afterEach(() => vi.unstubAllGlobals());

	it('is kept for each chat, with its path, and after a restart; a damaged record is dropped', async () => {
		const KEY = 'a1b2c3d4e5f60718';
		const panel = await fresh();

		panel.showingChat('A');
		panel.show('files');
		panel.setFolder(`@root/${KEY}/papers`);
		panel.showingChat('B');
		panel.show('files');
		panel.setFolder('@home');
		panel.showingChat('A');
		expect(panel.folder).toBe(`@root/${KEY}/papers`);

		const kept = appStorage.getItem('Margin.panelByChat') ?? '';
		const again = await fresh({ 'Margin.panelByChat': kept });

		again.showingChat('A');
		expect(again.folder).toBe(`@root/${KEY}/papers`);
		again.showingChat('B');
		expect(again.folder).toBe('@home');

		const hostile = await fresh({ 'Margin.panelByChat': kept.replace(KEY, 'ZZ') });

		hostile.showingChat('A');
		expect(hostile.folder).toBeNull();
	});
});
