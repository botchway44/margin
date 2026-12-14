import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SIDEBAR_ACTIONS_ITEMS, SIDEBAR_FOOTER_ITEMS } from '#lib/constants/ui.constants.ts';
import {
	SHORTCUTS,
	SHORTCUT_GROUPS,
	displayKeys,
	findShortcut,
	isTypingTarget,
	matchShortcut
} from '#lib/constants/shortcut-registry.ts';

/**
 * ONE registry lists every keyboard shortcut. This guard fails when a registered shortcut has no handler anywhere in the source, when two
 * shortcuts share keys, when a key the desktop shell or the system owns is reused, when a sidebar destination has no entry, and when a
 * handler is bound to an id that is not registered. A new destination or feature adds its entry here (AGENTS.md).
 */
const SRC = join(import.meta.dirname, '../../src');

function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);

		if (statSync(path).isDirectory()) return sources(path);

		return /\.(svelte|ts)$/.test(path) && !path.endsWith('shortcut-registry.ts') ? [path] : [];
	});
}

const boundIds = new Set(
	sources(SRC).flatMap((file) =>
		[...readFileSync(file, 'utf8').matchAll(/onShortcut\(\s*'([a-z0-9-]+)'/g)].map((m) => m[1])
	)
);

function press(init: Partial<KeyboardEvent> & { code: string }) {
	return { altKey: false, ctrlKey: false, metaKey: true, shiftKey: false, ...init } as KeyboardEvent;
}

describe('shortcut registry', () => {
	it('has an id, a label, keys and a group for every entry, and ids are unique', () => {
		const ids = SHORTCUTS.map((s) => s.id);

		expect(new Set(ids).size).toBe(ids.length);

		for (const s of SHORTCUTS) {
			expect(s.label.length).toBeGreaterThan(0);
			expect(s.keys.length).toBeGreaterThan(1);
			expect(SHORTCUT_GROUPS).toContain(s.group);
		}
	});

	it('gives no two shortcuts the same keys', () => {
		const seen = new Map<string, string>();

		for (const s of SHORTCUTS) {
			const sig = [...s.keys].sort().join('+');

			expect(seen.get(sig), `${s.id} shares keys with ${seen.get(sig)}`).toBeUndefined();
			seen.set(sig, s.id);
		}
	});

	it('every registered shortcut has a handler bound with onShortcut(id, ...)', () => {
		const missing = SHORTCUTS.filter((s) => !boundIds.has(s.id)).map((s) => s.id);

		expect(missing).toEqual([]);
	});

	it('no handler is bound to an id the registry does not know', () => {
		const known = new Set(SHORTCUTS.map((s) => s.id));

		expect([...boundIds].filter((id) => !known.has(id))).toEqual([]);
	});

	it('every sidebar destination has an entry, and its row shows that entry keys', () => {
		for (const item of [...SIDEBAR_ACTIONS_ITEMS, ...SIDEBAR_FOOTER_ITEMS]) {
			const entry = SHORTCUTS.find((s) => s.destination === item.action);

			expect(entry, `${item.tooltip} has no shortcut`).toBeDefined();
			expect(item.keys, `${item.tooltip} row shows no keys`).toEqual(entry?.keys);
		}
	});

	it('avoids keys the desktop shell and the system already own', () => {
		// desktop/main.js menu accelerators and the macOS app/window/edit defaults
		const owned = [
			'cmd+o', 'cmd+t', 'cmd+w', 'cmd+l', 'cmd+r', 'cmd+q', 'cmd+h', 'cmd+m', 'cmd+z', 'cmd+x', 'cmd+c', 'cmd+v', 'cmd+a',
			'shift+cmd+b', 'shift+cmd+r', 'shift+cmd+t', 'shift+cmd+escape', 'cmd+0', 'alt+cmd+i'
		];
		const clash = SHORTCUTS.filter((s) => owned.includes(displayKeys(s).join('+').toLowerCase()));

		// Cmd+W is deliberately the window-close shortcut that closes a tab first; it is registered, not a stray clash
		expect(clash.filter((s) => s.id !== 'close-window').map((s) => s.id)).toEqual([]);
	});

	it('Ask about the selection is Shift+Cmd+A, bound, and a desktop menu item too; Shift+Cmd+N is gone (docs/plans/select-and-ask.md 3.3)', () => {
		const ask = findShortcut('ask-selection');

		expect(displayKeys(ask)).toEqual(['shift', 'cmd', 'a']);
		expect(ask.desktopMenu).toBe(true);
		expect(SHORTCUTS.some((s) => (s.id as string) === 'note-selection')).toBe(false);
		expect(matchShortcut(press({ code: 'KeyA', shiftKey: true }))?.id).toBe('ask-selection');
	});

	it('a key flagged desktopMenu really is a menu accelerator in desktop/main.js', () => {
		const menu = readFileSync(join(import.meta.dirname, '../../../../../desktop/main.js'), 'utf8');

		for (const entry of SHORTCUTS.filter((s) => s.desktopMenu)) {
			const accelerator = `CmdOrCtrl+${displayKeys(entry).includes('shift') ? 'Shift+' : ''}${displayKeys(entry).at(-1)?.toUpperCase()}`;

			expect(menu, `${entry.id} is flagged desktopMenu but has no menu item`).toContain(`accelerator: '${accelerator}'`);
		}

		expect(menu).toContain("accelerator: 'CmdOrCtrl+Shift+A'");
	});

	it('matches a real key event to exactly one shortcut', () => {
		expect(matchShortcut(press({ code: 'Digit1' }))?.id).toBe('go-home');
		expect(matchShortcut(press({ code: 'KeyO', shiftKey: true }))?.id).toBe('new-chat');
		expect(matchShortcut(press({ code: 'KeyP', shiftKey: true }))?.id).toBe('pin-chat');
		expect(matchShortcut(press({ code: 'Slash' }))?.id).toBe('shortcuts-help');
		expect(matchShortcut(press({ code: 'Comma' }))?.id).toBe('open-settings');
		// extra modifiers never match a plain shortcut
		expect(matchShortcut(press({ code: 'Digit1', shiftKey: true }))).toBeUndefined();
		expect(matchShortcut(press({ code: 'Digit1', metaKey: false }))).toBeUndefined();
		// Ctrl stands in for Cmd off the Mac
		expect(matchShortcut(press({ code: 'Digit1', metaKey: false, ctrlKey: true }))?.id).toBe('go-home');
	});

	it('looks a shortcut up by id', () => {
		expect(findShortcut('pin-chat').label).toMatch(/pin/i);
	});

	it('knows typing targets, so bare keys never fire while writing', () => {
		expect(isTypingTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
		expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
		expect(isTypingTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
		expect(isTypingTarget(null)).toBe(false);
	});
});
