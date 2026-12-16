/** The rows of the side panel's two menus (docs/plans/panel-tabs.md 2): + lists only what can be made now, the views button lists the system views. The empty state shows the same rows as + (one place, so they never drift). */
import { BOARD_META, type TabIcon, VIEWS } from './panel-tab-meta.ts';
import { panelMenu } from '#lib/stores/panel-menu.svelte.ts';
import { viewItem } from '#lib/stores/panel-tabs.ts';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import FileIcon from 'phosphor-svelte/lib/FileIcon';
import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';

export interface MenuRow {
	id: string;
	label: string;
	icon: TabIcon;
	/** the id in the shortcut registry, shown at the right */
	shortcut: string | null;
	testid: string;
	/** a thin line above this row */
	separatorBefore?: boolean;
	run: () => void;
}

/** + : a new Browser tab, the Board (where the chat has one: not on the new-chat page), a line, then File... */
export function newRows(): MenuRow[] {
	const rows: MenuRow[] = [{ icon: GlobeIcon, id: 'browser', label: 'Browser tab', run: () => sidePanel.newBrowserTab(), shortcut: 'panel-new-browser', testid: 'panel-new-browser' }];

	if (sidePanel.boardChat !== null) rows.push({ icon: BOARD_META.icon, id: 'board', label: BOARD_META.label, run: () => sidePanel.openBoard(), shortcut: 'panel-board', testid: 'panel-new-board' });

	rows.push({ icon: FileIcon, id: 'file', label: 'File...', run: () => sidePanel.show('files'), separatorBefore: true, shortcut: 'panel-files', testid: 'panel-new-file' });

	return rows;
}

/** The views button: each view opens as a closable tab. Runs is there only on a scheduled run's own chat. */
export function viewRows(runs: boolean): MenuRow[] {
	return VIEWS.filter((v) => v.id !== 'runs' || runs).map((v) => ({ icon: v.icon, id: v.id, label: v.label, run: () => sidePanel.openTab(viewItem(v.id)), shortcut: v.shortcut, testid: `panel-view-${v.id}` }));
}

/** Picks a row: the menu closes, then the row does its work. */
export function pick(row: MenuRow) {
	panelMenu.set(null);
	row.run();
}
