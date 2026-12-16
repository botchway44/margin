/**
 * THE one list of keyboard shortcuts: what each one is called, its keys, where it works, and the sidebar destination it opens.
 * Everything that shows or answers a key reads this file: the hints on sidebar rows, menu items and tooltips (`KeyboardShortcutInfo`),
 * the 'Keyboard shortcuts' dialog (Cmd+/), and the one key handler (`shortcuts.ts`). A handler is bound with `onShortcut('<id>', fn)`;
 * `tests/unit/shortcut-registry.test.ts` fails when an entry has no handler, two entries share keys, or a sidebar destination has none.
 * A new destination or feature adds its entry HERE (AGENTS.md).
 *
 * Keys: Cmd plus a digit for the places in the sidebar (Cmd+1 Home ... in the sidebar's order); Cmd+Shift+letter for chat actions;
 * Option+Cmd for the side panel (1-6 its views, T a new browser tab, B the whiteboard, 0 the views menu). Nothing the desktop shell (desktop/main.js: Cmd+O, T, W, L, Shift+B/R/T/Esc) or macOS (Cmd+H, M, Q, R) owns,
 * and every key is matched by its physical code, so a layout or the Option key never changes it.
 */
import { SidebarAction } from '#lib/enums/ui.enums.ts';

export const SHORTCUT_GROUPS = ['Go to', 'Chat', 'Side panel', 'App'] as const;

export type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number];

export interface ShortcutDef {
	id: string;
	label: string;
	/** What the key shows, in display order: modifiers ('alt', 'shift', 'cmd'), then one key ('o', '1', ',', 'up'). */
	keys: string[];
	group: ShortcutGroup;
	/** Where it works: anywhere, or only while a chat is open. */
	scope: 'global' | 'chat';
	/** The sidebar row it belongs to, so the guard can tell a destination has no entry. */
	destination?: SidebarAction;
	/** Cmd on a Mac, Ctrl elsewhere and never the other (Ctrl+W deletes a word in a text field). */
	platformKeyOnly?: boolean;
	/** The desktop app ALSO has it as a menu accelerator (desktop/main.js), because a focused web page swallows keys but a menu item does not. The guard checks the menu really has it. */
	desktopMenu?: boolean;
}

export const SHORTCUTS: ShortcutDef[] = [
	{ destination: SidebarAction.HOME, group: 'Go to', id: 'go-home', keys: ['cmd', '1'], label: 'Home', scope: 'global' },
	{ destination: SidebarAction.NEW_CHAT, group: 'Go to', id: 'new-chat', keys: ['shift', 'cmd', 'o'], label: 'New chat', scope: 'global' },
	{ destination: SidebarAction.SEARCH, group: 'Go to', id: 'search', keys: ['cmd', 'k'], label: 'Search', scope: 'global' },
	{ destination: SidebarAction.SCHEDULED, group: 'Go to', id: 'go-scheduled', keys: ['cmd', '2'], label: 'Scheduled', scope: 'global' },
	{ destination: SidebarAction.UPDATES, group: 'Go to', id: 'go-updates', keys: ['cmd', '3'], label: 'Updates', scope: 'global' },
	{ destination: SidebarAction.SYSTEMS, group: 'Go to', id: 'go-systems', keys: ['cmd', '4'], label: 'Systems', scope: 'global' },
	{ group: 'Go to', id: 'go-connectors', keys: ['cmd', '5'], label: 'Connectors', scope: 'global' },
	{ group: 'Go to', id: 'go-signins', keys: ['cmd', '6'], label: 'Browser sign-ins', scope: 'global' },
	{ destination: SidebarAction.MEMORY, group: 'Go to', id: 'go-memory', keys: ['cmd', '7'], label: 'Memory', scope: 'global' },
	{ destination: SidebarAction.PROJECTS, group: 'Go to', id: 'go-projects', keys: ['cmd', '8'], label: 'Projects', scope: 'global' },
	{ destination: SidebarAction.MANAGE_MODELS, group: 'Go to', id: 'open-models', keys: ['shift', 'cmd', 'm'], label: 'Models', scope: 'global' },
	{ destination: SidebarAction.SETTINGS, group: 'Go to', id: 'open-settings', keys: ['cmd', ','], label: 'Settings', scope: 'global' },
	{ group: 'Go to', id: 'go-back', keys: ['cmd', '['], label: 'Back', scope: 'global' },
	{ group: 'Go to', id: 'go-forward', keys: ['cmd', ']'], label: 'Forward', scope: 'global' },

	{ group: 'Chat', id: 'pin-chat', keys: ['shift', 'cmd', 'p'], label: 'Pin or unpin this chat', scope: 'chat' },
	{ group: 'Chat', id: 'pin-selection', keys: ['shift', 'cmd', 'k'], label: 'Pin the selected words', scope: 'chat' },
	{ desktopMenu: true, group: 'Chat', id: 'ask-selection', keys: ['shift', 'cmd', 'a'], label: 'Ask about the selection', scope: 'global' },
	{ group: 'Chat', id: 'edit-chat', keys: ['shift', 'cmd', 'e'], label: 'Rename this chat', scope: 'chat' },
	{ group: 'Chat', id: 'export-chat', keys: ['shift', 'cmd', 's'], label: 'Export this chat', scope: 'chat' },
	{ group: 'Chat', id: 'delete-chat', keys: ['shift', 'cmd', 'd'], label: 'Delete this chat', scope: 'chat' },
	{ group: 'Chat', id: 'compact-chat', keys: ['alt', 'cmd', 'c'], label: 'Compact this chat', scope: 'chat' },
	{ group: 'Chat', id: 'stop-generating', keys: ['cmd', '.'], label: 'Stop generating', scope: 'chat' },
	{ group: 'Chat', id: 'focus-message', keys: ['shift', 'cmd', 'f'], label: 'Focus the message box', scope: 'global' },
	{ group: 'Chat', id: 'model-picker', keys: ['alt', 'cmd', 'p'], label: 'Pick the model for this chat', scope: 'chat' },
	{ group: 'Chat', id: 'prev-chat', keys: ['shift', 'cmd', 'up'], label: 'Previous chat', scope: 'global' },
	{ group: 'Chat', id: 'next-chat', keys: ['shift', 'cmd', 'down'], label: 'Next chat', scope: 'global' },
	{ group: 'Chat', id: 'prev-tab', keys: ['alt', 'shift', 'cmd', '['], label: 'Previous tab', scope: 'global' },
	{ group: 'Chat', id: 'next-tab', keys: ['alt', 'shift', 'cmd', ']'], label: 'Next tab', scope: 'global' },
	{ group: 'Chat', id: 'close-tab', keys: ['shift', 'cmd', 'x'], label: 'Close tab', scope: 'global' },
	{ group: 'Chat', id: 'close-window', keys: ['cmd', 'w'], label: 'Close tab, then the window', desktopMenu: true, platformKeyOnly: true, scope: 'global' },

	{ group: 'Side panel', id: 'toggle-panel', keys: ['cmd', 'j'], label: 'Open or close the side panel', scope: 'global' },
	{ group: 'Side panel', id: 'panel-files', keys: ['alt', 'cmd', '1'], label: 'Files', scope: 'global' },
	{ group: 'Side panel', id: 'panel-new-browser', keys: ['alt', 'cmd', 't'], label: 'New browser tab in the side panel', scope: 'global' },
	{ group: 'Side panel', id: 'panel-board', keys: ['alt', 'cmd', 'b'], label: 'Open this chat’s whiteboard', scope: 'chat' },
	{ group: 'Side panel', id: 'panel-views', keys: ['alt', 'cmd', '0'], label: 'Open the views menu (Files, Tasks, Context, Logs)', scope: 'global' },
	{ group: 'Side panel', id: 'panel-browser', keys: ['alt', 'cmd', '2'], label: 'Browser', scope: 'global' },
	{ group: 'Side panel', id: 'panel-tasks', keys: ['alt', 'cmd', '3'], label: 'Tasks', scope: 'global' },
	{ group: 'Side panel', id: 'panel-context', keys: ['alt', 'cmd', '6'], label: 'Context (what is in the next prompt)', scope: 'global' },
	{ group: 'Side panel', id: 'panel-logs', keys: ['alt', 'cmd', '4'], label: 'Logs', scope: 'global' },
	{ group: 'Side panel', id: 'panel-runs', keys: ['alt', 'cmd', '5'], label: 'Runs (on a scheduled run’s chat)', scope: 'chat' },

	{ group: 'App', id: 'toggle-sidebar', keys: ['cmd', 'b'], label: 'Show or hide the sidebar', scope: 'global' },
	{ group: 'App', id: 'shortcuts-help', keys: ['cmd', '/'], label: 'Keyboard shortcuts', scope: 'global' }
];

export type ShortcutId = string;

export function findShortcut(id: ShortcutId): ShortcutDef {
	const found = SHORTCUTS.find((s) => s.id === id);

	if (!found) throw new Error(`Unknown shortcut: ${id}`);

	return found;
}

/** The keys of one entry, for a hint. */
export function shortcutKeys(id: ShortcutId): string[] {
	return findShortcut(id).keys;
}

export function displayKeys(def: ShortcutDef): string[] {
	return def.keys;
}

const NAMED_CODES: Record<string, string> = {
	',': 'Comma',
	'.': 'Period',
	'/': 'Slash',
	'[': 'BracketLeft',
	']': 'BracketRight',
	down: 'ArrowDown',
	up: 'ArrowUp'
};

/** The physical key (`KeyboardEvent.code`) a registry key stands for. */
function codeOf(key: string): string {
	if (NAMED_CODES[key]) return NAMED_CODES[key];

	return /^[0-9]$/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`;
}

const MODIFIERS = new Set(['alt', 'cmd', 'shift']);

/** The entry a key press is, or undefined. Cmd means Meta or Ctrl; Shift and Option must be exactly as registered. */
export function matchShortcut(event: KeyboardEvent, isApple = true): ShortcutDef | undefined {
	return SHORTCUTS.find((def) => {
		const key = def.keys.find((k) => !MODIFIERS.has(k)) ?? '';

		if (event.code !== codeOf(key)) return false;

		if (event.shiftKey !== def.keys.includes('shift') || event.altKey !== def.keys.includes('alt')) return false;

		if (def.platformKeyOnly) return isApple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;

		return event.metaKey || event.ctrlKey;
	});
}

/** True where a letter goes into text, so a key without Cmd must not act. Every registered key has Cmd, but the dispatcher still asks. */
export function isTypingTarget(target: EventTarget | null): boolean {
	const el = target as { tagName?: string; isContentEditable?: boolean } | null;

	if (!el?.tagName) return false;

	return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || Boolean(el.isContentEditable);
}

const TEXT_GLYPHS: Record<string, string> = { alt: '⌥', cmd: '⌘', down: '↓', shift: '⇧', up: '↑' };

/** The keys of one entry as plain text, for a tooltip or a title: "⇧⌘P". */
export function shortcutText(id: ShortcutId): string {
	return findShortcut(id)
		.keys.map((k) => TEXT_GLYPHS[k] ?? k.toUpperCase())
		.join('');
}
