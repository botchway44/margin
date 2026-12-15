/**
 * What the side panel remembers for each chat (docs/plans/per-chat-panel.md): open or closed, the tab, the file, the PDF page and how far a text file
 * was scrolled. Pure (no store, no storage), so saving, loading and the cap are tested alone. A chat with no record is clean.
 *
 * Kept as one list, least recently used first, at most MAX_CHATS long. A picture opened from an attachment is never in it (it lives in memory only), and
 * neither is the new-chat page's own panel: it has no chat to belong to yet.
 */
import { NEW_CHAT_DRAFT_KEY } from '#lib/constants/chat-form.constants.ts';

export type PanelTab = 'files' | 'browser' | 'tasks' | 'context' | 'logs';

export interface ChatPanel {
	/** the PDF page on screen, when `file` is a PDF */
	page: number | null;
	/** the panel is open */
	open: boolean;
	/** how far a text file was scrolled (px) */
	scroll: number | null;
	/** the file shown in the Files tab, or null for the list */
	file: string | null;
	tab: PanelTab;
}

export const PANEL_TABS: PanelTab[] = ['files', 'browser', 'tasks', 'context', 'logs'];
export const PANEL_BY_CHAT_KEY = 'Margin.panelByChat';
export const MAX_CHATS = 200;
const MAX_NUMBER = 1e9; // also rules out Infinity and NaN
/** the two keys the panel used before it was kept per chat: removed at the first start, never copied (a chat with no record starts clean) */
export const OLD_PANEL_KEYS = ['Margin.sidePanelTab', 'Margin.sidePanelOpen'];

/** A chat the panel has no record for: closed, on the Files list, nothing open. */
export function cleanPanel(): ChatPanel {
	return { file: null, open: false, page: null, scroll: null, tab: 'files' };
}

function asTab(value: string): PanelTab {
	return PANEL_TABS.find((t) => t === value) ?? 'files';
}

function readEntry(item: object | null): [string, ChatPanel] | null {
	if (!item || typeof item !== 'object' || !('key' in item) || typeof item.key !== 'string' || item.key === '' || item.key === NEW_CHAT_DRAFT_KEY) return null;

	const file = 'file' in item && typeof item.file === 'string' ? item.file : null;

	return [
		item.key,
		{
			file,
			open: 'open' in item && item.open === true,
			// a page or a scroll belongs to a file: with no file there is nothing to be on
			page: file && 'page' in item && typeof item.page === 'number' && item.page >= 1 && item.page < MAX_NUMBER ? item.page : null,
			scroll: file && 'scroll' in item && typeof item.scroll === 'number' && item.scroll >= 0 && item.scroll < MAX_NUMBER ? item.scroll : null,
			tab: 'tab' in item && typeof item.tab === 'string' ? asTab(item.tab) : 'files'
		}
	];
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
	return !p.open && p.tab === 'files' && p.file === null;
}
