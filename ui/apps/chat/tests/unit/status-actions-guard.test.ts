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
	it('is rendered by exactly four components: HomeRow, the Home For you and Needs you cards and a connector\'s own page header', () => {
		expect(using('<StatusActions')).toEqual(['connectors/ConnectorDetail.svelte', 'home/ForYouCard.svelte', 'home/HomeRow.svelte', 'home/NeedsYouCard.svelte']);
	});

	it('is reached by every place that gives HomeRow an actions snippet', () => {
		const places = files.filter((f) => f.text.includes('<HomeRow') && f.text.includes('snippet actions()')).map((f) => f.path).sort();

		expect(places).toEqual(['connectors/ConnectorAccounts.svelte', 'models/installed/ModelDownloads.svelte', 'projects/ProjectFolders.svelte', 'signins/SignInsList.svelte', 'systems/SystemsPanel.svelte', 'systems/SystemsWatcherRow.svelte']);
	});

	it('has ONE status dot (StatusDot), drawn by the shared pill (StatusActions, and the chip of a HomeRow that asks for a shape, like Connectors), Home\'s compact Systems row, the model activity chart header, the run status and the Context tab\'s status line, and nowhere else', () => {
		expect(using('<StatusDot')).toEqual(['context/ContextView.svelte', 'home/HomeRow.svelte', 'home/HomeSystemsRow.svelte', 'home/ModelActivityChart.svelte', 'misc/StatusActions.svelte', 'scheduled/RunStatus.svelte']);
		expect(using('data-testid="status-dot"')).toEqual(['misc/StatusDot.svelte']);
	});

	it('draws a down system with the destructive token, a stopped one as a hollow ring and a starting one pulsing only when motion is allowed', () => {
		const dot = files.find((f) => f.path === 'misc/StatusDot.svelte')?.text ?? '';

		expect(dot).toMatch(/down: 'bg-destructive'/);
		expect(dot).toMatch(/stopped: 'border border-muted-foreground bg-transparent'/);
		expect(dot).toMatch(/motion-safe:animate-pulse/);
		expect(dot).toMatch(/aria-hidden="true"/);
	});

	it('is not copied: no other file builds that column', () => {
		expect(using('data-testid="status-actions"')).toEqual(['misc/StatusActions.svelte']);
		expect(using('system-side')).toEqual([]);
	});
});
