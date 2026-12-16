/**
 * The side panel's tab strip as plain data (docs/plans/panel-tabs.md): what a tab is, opening, selecting and closing, matching the browser pages
 * to the desktop app's own tabs, and the conversion to and from what is kept per chat (stores/panel-by-chat.ts). Pure: no store, no storage, no window,
 * so every rule is tested alone (tests/unit/panel-tabs.test.ts). The store (side-panel.svelte.ts) holds one of these per chat on screen.
 *
 * Kinds: `browser` (a live page; the desktop app owns it, so this only keeps its place in the order), `file` (a path in the chat's folder),
 * `doc` (a picture or PDF from an attachment, memory only), `view` (Files, Tasks, Context, Logs, Runs: one tab each), and `board` (the chat's one whiteboard: docs/plans/chat-whiteboard.md; `boardItem()`).
 */
import { bareTab, type ChatPanel, type SavedTab } from './panel-by-chat.ts';

export type ViewId = 'files' | 'tasks' | 'context' | 'logs' | 'runs';

/** The whiteboard (docs/plans/chat-whiteboard.md) is the `board` kind: one per chat, so its id is always 'board'. Built in slice 1 of the whiteboard (C-399). */
export const BOARD_READY = true;

interface ItemBase {
	/** unique in a strip: 'b<desktop tab>', 'pending-<n>' (a browser page not matched yet), 'board', 'view:<name>', 'file:<path>', 'doc' */
	id: string;
}

export interface BrowserItem extends ItemBase {
	kind: 'browser';
	/** the desktop app's tab number, or null for a place kept from before a restart (tab numbers do not survive one) */
	tab: number | null;
}

export interface BoardItem extends ItemBase {
	kind: 'board';
}

export interface ViewItem extends ItemBase {
	kind: 'view';
	view: ViewId;
	/** the Files view's current folder inside the chat's folder (null: the top, `work`); no other view has one */
	path: string | null;
}

export interface FileItem extends ItemBase {
	kind: 'file';
	path: string;
	page: number | null;
	scroll: number | null;
}

export interface DocItem extends ItemBase {
	kind: 'doc';
}

export type PanelItem = BrowserItem | BoardItem | ViewItem | FileItem | DocItem;

export interface PanelState {
	items: PanelItem[];
	/** the id of the tab on screen, or null for the empty state */
	active: string | null;
}

export const emptyState = (): PanelState => ({ active: null, items: [] });

export const browserItem = (tab: number): BrowserItem => ({ id: `b${tab}`, kind: 'browser', tab });
export const viewItem = (view: ViewId, path: string | null = null): ViewItem => ({ id: `view:${view}`, kind: 'view', path, view });
export const fileItem = (path: string, page: number | null = null, scroll: number | null = null): FileItem => ({ id: `file:${path}`, kind: 'file', page, path, scroll });
export const docItem = (): DocItem => ({ id: 'doc', kind: 'doc' });
export const boardItem = (): BoardItem => ({ id: 'board', kind: 'board' });

export const activeItem = (state: PanelState): PanelItem | null => state.items.find((i) => i.id === state.active) ?? null;

/** Opens a tab at the end, or selects it when it is already there (a view, a file and the doc are one tab each). */
export function openItem(state: PanelState, item: PanelItem): PanelState {
	if (item.kind === 'board' && !BOARD_READY) return state;

	return { active: item.id, items: state.items.some((i) => i.id === item.id) ? state.items : [...state.items, item] };
}

export function selectItem(state: PanelState, id: string): PanelState {
	return state.items.some((i) => i.id === id) ? { ...state, active: id } : state;
}

/** The tab to land on after `id` goes: the one that took its place, else the one before it. */
function neighbour(items: PanelItem[], at: number): string | null {
	return (items[at] ?? items[at - 1] ?? null)?.id ?? null;
}

/** Closes a tab. Closing the one on screen moves to its neighbour; closing the last leaves the empty state. Nothing it showed is deleted. */
export function closeItem(state: PanelState, id: string): PanelState {
	const at = state.items.findIndex((i) => i.id === id);

	if (at === -1) return state;

	const items = state.items.filter((i) => i.id !== id);

	return { active: state.active === id ? neighbour(items, at) : state.active, items };
}

/** Changes the page or scroll kept on a file tab. */
export function updateFile(state: PanelState, id: string, change: { page?: number | null; scroll?: number | null }): PanelState {
	return { ...state, items: state.items.map((i) => (i.kind === 'file' && i.id === id ? { ...i, ...change } : i)) };
}

/** Changes the folder kept on the Files view's tab. */
export function updateFolder(state: PanelState, path: string | null): PanelState {
	return { ...state, items: state.items.map((i) => (i.kind === 'view' && i.view === 'files' ? { ...i, path } : i)) };
}

/**
 * Matches the browser tabs in the strip to the desktop app's list (the desktop app is the source of truth for which pages exist):
 * a place kept from before a restart takes the next desktop tab it has no tab for, in order; a tab that is gone leaves the strip; a new one goes at the end.
 * While a browser tab is on screen the active tab follows the desktop app's (the agent or the person changed it there).
 * `desktop` is the desktop app's tab numbers in its order; `desktopActive` the one it shows.
 */
export function syncBrowser(state: PanelState, desktop: number[], desktopActive: number | null): PanelState {
	const alive = new Set(desktop);
	const held = new Set(state.items.flatMap((i) => (i.kind === 'browser' && i.tab !== null && alive.has(i.tab) ? [i.tab] : [])));
	const free = desktop.filter((t) => !held.has(t));
	const renamed = new Map<string, string>();
	const items: PanelItem[] = [];

	for (const item of state.items) {
		if (item.kind !== 'browser') items.push(item);
		else if (item.tab !== null) {
			if (alive.has(item.tab)) items.push(item);
		} else {
			const tab = free.shift();

			if (tab !== undefined) {
				const next = browserItem(tab);

				renamed.set(item.id, next.id);
				items.push(next);
			}
		}
	}

	for (const tab of free) items.push(browserItem(tab));

	const was = state.active;
	const carried = was === null ? null : (renamed.get(was) ?? was);

	let active = carried !== null && items.some((i) => i.id === carried) ? carried : was === null ? null : neighbour(items, state.items.findIndex((i) => i.id === was));

	const now = items.find((i) => i.id === active);

	// on a browser tab the desktop app's choice rules
	if (now?.kind === 'browser' && desktopActive !== null && alive.has(desktopActive)) active = `b${desktopActive}`;

	// nothing was on screen and a page appeared (the agent opened one): it is shown, not left hidden behind the empty state
	if (active === null && items.length > 0) active = desktopActive !== null && alive.has(desktopActive) ? `b${desktopActive}` : (items.at(-1)?.id ?? null);

	return { active, items };
}

/** Everything the strip keeps for a chat: the doc and the Runs tab are memory-only, so they are left out (and the active tab is the nearest one that stays). */
export function toRecord(state: PanelState, open: boolean): ChatPanel {
	const keep = state.items.filter((i) => i.kind !== 'doc' && !(i.kind === 'view' && i.view === 'runs'));
	const tabs = keep.map(savedTab);
	const at = state.items.findIndex((i) => i.id === state.active);

	// the active tab, or (when it is not kept) the nearest kept one before it
	let index: number | null = null;

	for (let i = at; i >= 0 && index === null; i--) {
		const k = keep.indexOf(state.items[i]);

		if (k !== -1) index = k;
	}

	return { active: index ?? (tabs.length > 0 ? 0 : null), open, tabs };
}

function savedTab(item: PanelItem): SavedTab {
	if (item.kind === 'file') return { kind: 'file', page: item.page, path: item.path, scroll: item.scroll, view: null };

	if (item.kind === 'view') return { ...bareTab('view'), path: item.view === 'files' ? item.path : null, view: item.view };

	return bareTab(item.kind === 'board' ? 'board' : 'browser');
}

/** The strip as it was kept. Browser places have no tab yet (`pending-<n>`): the first answer from the desktop app fills them in. */
export function fromRecord(record: ChatPanel): PanelState {
	const items: PanelItem[] = [];
	const ids: (string | null)[] = [];

	record.tabs.forEach((t, n) => {
		const item = readItem(t, n);

		ids.push(item?.id ?? null);

		if (item) items.push(item);
	});

	const wanted = record.active === null ? null : (ids[record.active] ?? null);

	return { active: wanted ?? items.at(-1)?.id ?? null, items };
}

function readItem(t: SavedTab, n: number): PanelItem | null {
	if (t.kind === 'browser') return { id: `pending-${n}`, kind: 'browser', tab: null };

	if (t.kind === 'board') return BOARD_READY ? { id: 'board', kind: 'board' } : null;

	if (t.kind === 'file') return t.path ? fileItem(t.path, t.page, t.scroll) : null;

	return t.view === 'files' || t.view === 'tasks' || t.view === 'context' || t.view === 'logs' ? viewItem(t.view, t.view === 'files' ? t.path : null) : null;
}

/**
 * The desktop app's list was read: the strip follows it (syncBrowser), and when a browser tab was asked for (`want`: the shortcut, the +) the one that now exists is shown.
 * `want` is returned still true only when nothing could be shown yet, so the caller keeps it until the answer comes (and clears it when none ever will).
 */
export function listedStrip(state: PanelState, desktop: number[], desktopActive: number | null, want: boolean): { state: PanelState; want: boolean } {
	const next = syncBrowser(state, desktop, desktopActive);
	const browsers = next.items.filter((i) => i.kind === 'browser');

	if (!want || browsers.length === 0) return { state: next, want };

	const shown = desktopActive === null ? undefined : browsers.find((i) => i.kind === 'browser' && i.tab === desktopActive);

	return { state: { ...next, active: (shown ?? browsers.at(-1))?.id ?? next.active }, want: false };
}
