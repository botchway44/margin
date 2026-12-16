/** How the side panel's tabs and menus name themselves: the label, icon and key of each view, and the label and icon of any tab in the strip (docs/plans/panel-tabs.md). */
import type { BrowserPage } from '#lib/stores/panel-browser.svelte.ts';
import type { PanelDoc } from '#lib/stores/panel-doc.ts';
import type { PanelItem, ViewId } from '#lib/stores/panel-tabs.ts';
import ChalkboardSimpleIcon from 'phosphor-svelte/lib/ChalkboardSimpleIcon';
import ClockIcon from 'phosphor-svelte/lib/ClockIcon';
import FileIcon from 'phosphor-svelte/lib/FileIcon';
import FolderIcon from 'phosphor-svelte/lib/FolderIcon';
import GaugeIcon from 'phosphor-svelte/lib/GaugeIcon';
import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
import ImageIcon from 'phosphor-svelte/lib/ImageIcon';
import ListChecksIcon from 'phosphor-svelte/lib/ListChecksIcon';
import ScrollIcon from 'phosphor-svelte/lib/ScrollIcon';

export type TabIcon = typeof FolderIcon;

/** The views, in the order the views menu lists them. `shortcut` is the id in the shortcut registry. */
export const VIEWS: { id: ViewId; label: string; icon: TabIcon; shortcut: string }[] = [
	{ icon: FolderIcon, id: 'files', label: 'Files', shortcut: 'panel-files' },
	{ icon: ListChecksIcon, id: 'tasks', label: 'Tasks', shortcut: 'panel-tasks' },
	{ icon: GaugeIcon, id: 'context', label: 'Context', shortcut: 'panel-context' },
	{ icon: ScrollIcon, id: 'logs', label: 'Logs', shortcut: 'panel-logs' },
	{ icon: ClockIcon, id: 'runs', label: 'Runs', shortcut: 'panel-runs' }
];

export const BOARD_META = { icon: ChalkboardSimpleIcon, label: 'Board' };

const baseName = (path: string): string => path.split('/').filter(Boolean).at(-1) ?? path;

/** What a tab is called: a page's title (else its address), a file's name, a view's name. */
export function tabLabel(item: PanelItem, pages: BrowserPage[], doc: PanelDoc | null): string {
	if (item.kind === 'browser') {
		const page = pages.find((p) => p.tab === item.tab);

		return page?.title || page?.url || 'New tab';
	}

	if (item.kind === 'file') return baseName(item.path);

	if (item.kind === 'doc') return doc?.name ?? 'Attachment';

	if (item.kind === 'board') return BOARD_META.label;

	return VIEWS.find((v) => v.id === item.view)?.label ?? item.view;
}

export function tabIcon(item: PanelItem, doc: PanelDoc | null): TabIcon {
	if (item.kind === 'browser') return GlobeIcon;

	if (item.kind === 'file') return FileIcon;

	if (item.kind === 'doc') return doc?.kind === 'image' ? ImageIcon : FileIcon;

	if (item.kind === 'board') return BOARD_META.icon;

	return VIEWS.find((v) => v.id === item.view)?.icon ?? FolderIcon;
}

/** the test id suffix of a tab: `side-tab-<this>` (a view by its name, every browser page, file and attachment by its kind) */
export const tabSlug = (item: PanelItem): string => (item.kind === 'view' ? item.view : item.kind);
