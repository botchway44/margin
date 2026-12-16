import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../../src/lib/${path}`, import.meta.url), 'utf8');

describe('every list row uses the one shared hover treatment', () => {
	it.each([
		['Scheduled', 'components/app/home/HomeRow.svelte'],
		['Updates', 'components/app/updates/UpdatesList.svelte'],
		['Runs tab', 'components/app/scheduled/RunsTab.svelte'],
		['side panel (the Files list)', 'components/app/side-panel/FilesList.svelte']
	])('%s rows carry LIST_ROW_CLASS', (_name, file) => {
		expect(read(file)).toContain('LIST_ROW_CLASS');
	});

	it('the sidebar chats and the search dialog carry the compact shared class, not their own fill', () => {
		for (const file of ['components/app/navigation/SidebarNavigation/SidebarNavigationConversationItem.svelte', 'components/app/dialogs/DialogSearch.svelte']) {
			const text = read(file);

			expect(text, file).toContain('LIST_ROW_COMPACT_CLASS');
			expect(text, file).not.toContain('hover:bg-foreground/10');
		}
	});

	it('Scheduled is one list with row dividers: no bordered card per job', () => {
		const text = read('components/app/scheduled/ScheduledList.svelte').split('data-testid="scheduled-list"')[1];

		expect(text).not.toMatch(/rounded-2xl border/);
		expect(text).toContain('<HomeRow');
	});

	it('no screen shows a job schedule as raw text', () => {
		for (const file of ['components/app/home/HomeOverview.svelte', 'services/home.service.ts']) expect(read(file), file).not.toMatch(/\$\{job\.schedule\}/);
	});
});
