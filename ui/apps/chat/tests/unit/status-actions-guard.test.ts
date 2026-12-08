import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// One layout for "status pill top right, buttons below it, aligned right": the shared StatusActions component. It is rendered only by HomeRow,
// and every card with a status and buttons goes through HomeRow. This guard lists the places, so a new copy of the markup fails the build.
const root = new URL('../../src/lib/components/app/', import.meta.url).pathname;

function svelteFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);

		return statSync(path).isDirectory() ? svelteFiles(path) : name.endsWith('.svelte') ? [path] : [];
	});
}

const files = svelteFiles(root).map((path) => ({ path: path.slice(root.length), text: readFileSync(path, 'utf8') }));
const using = (needle: string) => files.filter((f) => f.text.includes(needle)).map((f) => f.path).sort();

describe('the shared status-and-actions card layout', () => {
	it('is rendered by exactly two components, HomeRow and the Home For you card', () => {
		expect(using('<StatusActions')).toEqual(['home/ForYouCard.svelte', 'home/HomeRow.svelte']);
	});

	it('is reached by every place that gives HomeRow an actions snippet', () => {
		const places = files.filter((f) => f.text.includes('<HomeRow') && f.text.includes('snippet actions()')).map((f) => f.path).sort();

		expect(places).toEqual(['settings/SettingsChat/SettingsChatBrowserLogins.svelte', 'settings/SettingsChat/SettingsChatConnectorsTab.svelte', 'systems/SystemsPanel.svelte', 'systems/SystemsWatcherRow.svelte']);
	});

	it('is not copied: no other file builds that column', () => {
		expect(using('data-testid="status-actions"')).toEqual(['misc/StatusActions.svelte']);
		expect(using('system-side')).toEqual([]);
	});
});
