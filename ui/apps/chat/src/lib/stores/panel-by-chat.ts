/**
 * What the side panel remembers for each chat (docs/plans/per-chat-panel.md, docs/plans/panel-tabs.md 3): open or closed, the list of tabs in the strip
 * (each with its kind, and a path, page and scroll for a file) and which one is active. Pure (no store, no storage), so saving, loading, the one-time
 * conversion of the old record and the cap are tested alone. A chat with no record is clean.
 *
 * A browser tab is saved as a bare `{kind: 'browser'}`: the desktop app owns those tabs (desktop/browser/chat-tabs.js), so only their place in the order is kept.
 * A picture or PDF from an attachment is never in it (memory only), nor the Runs tab, and neither is the new-chat page's own panel: it has no chat to belong to yet.
 *
 * Kept as one list, least recently used first, at most MAX_CHATS long.
 */
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/chat-form.constants.ts';
import { spotOf } from '#lib/utils/files-path.ts';

/** the system views a tab can show; 'runs' exists only on a scheduled run's own chat and is never saved */
export type PanelView = 'files' | 'tasks' | 'context' | 'logs';

/** at most this many tabs are read back for a chat (a damaged or hostile file must not draw thousands), and at most this many browser places (the desktop app keeps 12 pages alive: desktop/browser/chat-tabs.js) */
export const MAX_TABS = 40;
export const MAX_BROWSER_PLACES = 12;
const SAVED_VIEWS: string[] = ['files', 'tasks', 'context', 'logs'];

/** One tab as kept in the file. `view` is set for kind 'view', `path` (with page and scroll) for kind 'file'. */
export interface SavedTab {
	kind: 'browser' | 'board' | 'file' | 'view';
	view: string | null;
	path: string | null;
	/** the PDF page on screen, when the tab is a PDF */
	page: number | null;
	/** how far a text file was scrolled (px) */
	scroll: number | null;
}

export interface ChatPanel {
	/** the panel is open */
	open: boolean;
	/** the index in `tabs` of the active tab, or null (nothing open: the empty state) */
	active: number | null;
	tabs: SavedTab[];
	/** the folder the Files browser was in (a path inside the chat's folder), kept whatever tabs are open; absent: the top (`work`) */
	folder?: string;
}

export const PANEL_BY_CHAT_KEY = 'Margin.panelByChat';
export const MAX_CHATS = 200;
const MAX_NUMBER = 1e9; // also rules out Infinity and NaN

/** the two keys the panel used before it was kept per chat: removed at the first start, never copied (a chat with no record starts clean) */
export const OLD_PANEL_KEYS = ['Margin.sidePanelTab', 'Margin.sidePanelOpen'];

/** A chat the panel has no record for: closed, no tabs. */
export function cleanPanel(): ChatPanel {
	return { active: null, open: false, tabs: [] };
}

export const bareTab = (kind: SavedTab['kind']): SavedTab => ({ kind, page: null, path: null, scroll: null, view: null });

/** A field of a damaged-or-not file, read without trusting it: a number at least `min`, or null. */
function num(v: object, key: string, min: number): number | null {
	const x: number | string | object | null | undefined = Reflect.get(v, key);

	return typeof x === 'number' && x >= min && x < MAX_NUMBER ? x : null;
}

function str(v: object, key: string): string | null {
	const x: number | string | object | null | undefined = Reflect.get(v, key);

	return typeof x === 'string' ? x : null;
}

/** A file of an attached folder (`@root/<chat>/...`) or a dropped one (`@drop/<chat>/...`) belongs to the chat it names: a remembered tab that names another chat is not this chat's and is dropped. */
function ownRootTab(path: string, chat: string): boolean {
	return !(path.startsWith('@root/') || path.startsWith('@drop/')) || path.split('/')[1] === chat;
}

function readTab(raw: object | null, chat: string): SavedTab | null {
	if (!raw || typeof raw !== 'object') return null;

	const kind = str(raw, 'kind');

	if (kind === 'browser' || kind === 'board') return bareTab(kind);

	if (kind === 'view') {
		const view = str(raw, 'view');

		if (!view || !SAVED_VIEWS.includes(view)) return null;

		return { ...bareTab('view'), view };
	}

	if (kind === 'file') {
		const path = str(raw, 'path');

		return path && ownRootTab(path, chat) ? { kind: 'file', page: num(raw, 'page', 1), path, scroll: num(raw, 'scroll', 0), view: null } : null;
	}

	return null;
}

/** The record the panel kept before it had tabs ({open, tab, file, page, scroll}), as a tab list. A record that said nothing stays clean. */
function migrateOld(item: object, chat: string): ChatPanel {
	const open = 'open' in item && item.open === true;
	const tab = str(item, 'tab') ?? 'files';
	const kept = str(item, 'file');
	const file = kept !== null && ownRootTab(kept, chat) ? kept : null;
	const tabs: SavedTab[] = [];

	let active: number | null = null;

	if (file) tabs.push({ kind: 'file', page: num(item, 'page', 1), path: file, scroll: num(item, 'scroll', 0), view: null });

	if (tab === 'browser') tabs.push(bareTab('browser'));
	else if (SAVED_VIEWS.includes(tab) && (tab !== 'files' || (open && !file))) tabs.push({ ...bareTab('view'), view: tab });

	// the tab that was on screen is the active one: the file (when it was the Files tab), else the last added
	if (tabs.length > 0) active = tab === 'files' && file ? 0 : tabs.length - 1;

	return { active, open, tabs };
}

function readEntry(item: object | null): [string, ChatPanel] | null {
	if (!item || typeof item !== 'object' || !('key' in item) || typeof item.key !== 'string' || item.key === '' || item.key === NEW_CHAT_DRAFT_KEY) return null;

	const open = 'open' in item && item.open === true;
	const panel = 'tabs' in item ? readNew(item, open, item.key) : migrateOld(item, item.key);
	// the Files browser's folder: a path the store would refuse (`..`, a leading `/`, a dot piece, the app's own names, too deep or too long) is dropped, and the browser starts at the top
	const folder = str(item, 'folder');

	return [item.key, folder !== null && spotOf(folder) !== null ? { ...panel, folder } : panel];
}

/** the identity of a tab as the strip knows it (panel-tabs.ts ids): a view, a file path and the board are one tab each; browser places have none (they are counted instead) */
function identity(t: SavedTab): string | null {
	return t.kind === 'view' ? `view:${t.view}` : t.kind === 'file' ? `file:${t.path}` : t.kind === 'board' ? 'board' : null;
}

function readNew(item: object, open: boolean, chat: string): ChatPanel {
	const list: unknown = 'tabs' in item ? item.tabs : null;
	const tabs: SavedTab[] = [];
	/** where each kept tab was in the file, so the saved `active` still points at the same tab */
	const from: number[] = [];
	const seen = new Set<string>();

	let places = 0;

	if (Array.isArray(list)) {
		for (const [n, raw] of list.entries()) {
			if (tabs.length >= MAX_TABS) break;

			const tab = readTab(raw, chat);
			const id = tab ? identity(tab) : null;

			if (!tab || (id !== null && seen.has(id)) || (tab.kind === 'browser' && places >= MAX_BROWSER_PLACES)) continue;

			if (id !== null) seen.add(id);

			if (tab.kind === 'browser') places++;

			tabs.push(tab);
			from.push(n);
		}
	}

	const saved = 'active' in item && typeof item.active === 'number' ? item.active : -1;
	// the saved active tab, or when it was dropped the last one kept
	const at = from.indexOf(saved);

	return { active: at !== -1 ? at : tabs.length > 0 ? tabs.length - 1 : null, open, tabs };
}

/** Reads what was saved; anything damaged is dropped (the chat starts clean), never thrown. */
export function parsePanels(text: string | null): Map<string, ChatPanel> {
	const out = new Map<string, ChatPanel>();

	if (!text) return out;

	let data: object | null = null;

	try {
		data = JSON.parse(text);
	} catch {
		return out;
	}

	if (!data || !('chats' in data) || !Array.isArray(data.chats)) return out;

	for (const raw of data.chats) {
		const item: object | null = raw;
		const entry = readEntry(item);

		if (entry) out.set(entry[0], entry[1]);
	}

	return capPanels(out);
}

/** The text to keep: the new-chat page's record is left out. */
export function serializePanels(panels: Map<string, ChatPanel>): string {
	const chats = [...panels].filter(([key]) => key !== NEW_CHAT_DRAFT_KEY).map(([key, p]) => ({ key, ...p }));

	return JSON.stringify({ chats });
}

/** The most recently used MAX_CHATS stay; the oldest (first in the map) go. */
export function capPanels(panels: Map<string, ChatPanel>): Map<string, ChatPanel> {
	while (panels.size > MAX_CHATS) {
		const oldest = panels.keys().next();

		if (oldest.done) break;

		panels.delete(oldest.value);
	}

	return panels;
}

/** Puts a chat's record last (most recently used), then trims. */
export function remember(panels: Map<string, ChatPanel>, key: string, panel: ChatPanel): void {
	panels.delete(key);
	panels.set(key, panel);
	capPanels(panels);
}

/** A record that says nothing a clean chat would not: not worth keeping. */
export function isClean(p: ChatPanel): boolean {
	return !p.open && p.tabs.length === 0 && p.folder === undefined;
}
