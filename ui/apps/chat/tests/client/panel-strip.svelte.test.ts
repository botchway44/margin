// The side panel's one tab strip and its two menus (docs/plans/panel-tabs.md), in a real browser with a fake desktop bridge (the real app is desktop/test/panel-tabs.mjs):
// the empty state, + and the views button as plain menus (the Board row only where the chat has a folder to keep a board in), views as closable tabs, the tab stop and Delete, and the folded strip under 1024 px.
import '../../src/app.css';
import SidePanel from '#lib/components/app/side-panel/SidePanel.svelte';
import { panelBrowser } from '#lib/stores/panel-browser.svelte.ts';
import { panelMenu } from '#lib/stores/panel-menu.svelte.ts';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

interface Call {
	action: string;
	args: Record<string, unknown>;
}

let calls: Call[] = [];
let pages: { tab: number; title: string; url: string }[] = [];
let chatCount = 0;

beforeEach(() => {
	calls = [];
	pages = [];
	// a new chat key each test: every test starts with a clean panel
	sidePanel.showingChat(`strip-${++chatCount}`);
	panelMenu.set(null);
	Object.defineProperty(window, 'desktop', {
		configurable: true,
		value: {
			browser: {
				run: async (action: string, args: Record<string, unknown> = {}) => {
					calls.push({ action, args });

					if (action === 'tabs') return { active: pages[0]?.tab ?? null, canGoBack: false, canGoForward: false, ok: true, tabs: pages };

					if (action === 'open') {
						pages = [...pages, { tab: pages.length + 1, title: 'New tab', url: 'about:blank' }];
					}

					if (action === 'close') pages = pages.filter((p) => p.tab !== args.tab);

					return { ok: true };
				}
			}
		}
	});
});

afterEach(() => {
	sidePanel.close();
	panelMenu.set(null);
	Reflect.deleteProperty(window, 'desktop');
});

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

async function until(check: () => boolean, ms = 10_000): Promise<void> {
	const end = Date.now() + ms;

	while (!check()) {
		if (Date.now() > end) throw new Error('timed out: ' + document.body.innerText.slice(0, 300));

		await new Promise((r) => setTimeout(r, 30));
	}
}

async function open() {
	sidePanel.isOpen = true;
	render(SidePanel);
	await until(() => byId('side-strip') !== null);
}

describe('the empty state', () => {
	it('is never blank: the + choices as rows, and where the views are', async () => {
		await page.viewport(1280, 800);
		await open();

		expect(byId('panel-empty')).not.toBeNull();
		expect(byId('panel-empty-browser')).not.toBeNull();
		expect(byId('panel-empty-file')).not.toBeNull();
		expect(byId('panel-empty-board')).not.toBeNull();
		expect(byId('panel-empty')!.textContent).toMatch(/Files, Tasks and Context are under/);
		expect(document.querySelectorAll('[role="tab"]')).toHaveLength(0);
	});
});

describe('the + menu on the new-chat page', () => {
	it('has no Board row: there is no chat folder yet to keep a board in', async () => {
		await page.viewport(1280, 800);
		sidePanel.showingChat('__new_chat__');
		await open();
		byId('panel-new')!.click();
		await until(() => byId('panel-new-menu') !== null);

		expect([...byId('panel-new-menu')!.querySelectorAll('[role="menuitem"]')].map((r) => r.getAttribute('data-testid'))).toEqual(['panel-new-browser', 'panel-new-file']);
		expect(sidePanel.boardChat).toBeNull();
		sidePanel.openBoard();
		expect(sidePanel.items).toEqual([]);
	});
});

describe('closeBoard (the model\'s board_hide)', () => {
	it('closes the Board tab and leaves the others, says false when there is none, and never touches a chat with no folder', async () => {
		await page.viewport(1280, 800);
		expect(sidePanel.closeBoard()).toBe(false);
		expect(sidePanel.boardTabOpen).toBe(false);

		sidePanel.backToFiles();
		sidePanel.openBoard();
		expect(sidePanel.boardTabOpen).toBe(true);
		expect(sidePanel.items.map((i) => i.kind)).toContain('board');

		expect(sidePanel.closeBoard()).toBe(true);
		expect(sidePanel.boardTabOpen).toBe(false);
		expect(sidePanel.items.map((i) => i.kind)).toEqual(['view']); // the Files tab stays
		expect(sidePanel.closeBoard()).toBe(false);

		sidePanel.showingChat('__new_chat__');
		expect(sidePanel.closeBoard()).toBe(false);
	});
});

describe('the + menu', () => {
	it('is a plain menu: Browser tab, Board, a line, File...; File... opens the Files list as a tab; Esc closes it and the + takes the focus back', async () => {
		await page.viewport(1280, 800);
		await open();
		byId('panel-new')!.click();
		await until(() => byId('panel-new-menu') !== null);

		expect(byId('panel-new')!.getAttribute('aria-expanded')).toBe('true');
		expect([...byId('panel-new-menu')!.querySelectorAll('[role="menuitem"]')].map((r) => r.getAttribute('data-testid'))).toEqual(['panel-new-browser', 'panel-new-board', 'panel-new-file']);
		expect(byId('panel-new-menu')!.querySelectorAll('[role="separator"]')).toHaveLength(1);
		await until(() => document.activeElement === byId('panel-new-browser'));
		byId('panel-new-menu')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
		await until(() => byId('panel-new-menu') === null);
		await until(() => document.activeElement === byId('panel-new'));
		byId('panel-new')!.click();
		await until(() => byId('panel-new-file') !== null);
		byId('panel-new-file')!.click();
		await until(() => byId('side-tab-files')?.getAttribute('aria-selected') === 'true');
		expect(byId('panel-new-menu')).toBeNull();
	});

	it('Browser tab asks the desktop app for a blank page and shows it as a tab', async () => {
		await page.viewport(1280, 800);
		await open();
		byId('panel-new')!.click();
		await until(() => byId('panel-new-browser') !== null);
		byId('panel-new-browser')!.click();
		await until(() => calls.some((c) => c.action === 'open' && c.args.url === 'about:blank'));
		await until(() => byId('side-tab-browser') !== null);
		expect(byId('side-tab-browser')!.getAttribute('aria-selected')).toBe('true');
	});
});

describe('the views button', () => {
	it('lists the views (no Runs outside a run chat, no Hidden browser) and a chosen view is a closable tab', async () => {
		await page.viewport(1280, 800);
		await open();
		byId('panel-views')!.click();
		await until(() => byId('panel-views-menu') !== null);

		expect([...byId('panel-views-menu')!.querySelectorAll('[role="menuitem"]')].map((r) => r.getAttribute('data-testid'))).toEqual(['panel-view-files', 'panel-view-tasks', 'panel-view-context', 'panel-view-logs']);
		byId('panel-view-tasks')!.click();
		await until(() => byId('side-tab-tasks')?.getAttribute('aria-selected') === 'true');
		expect(byId('panel-views-menu')).toBeNull();
		byId('side-tab-close')!.click();
		await until(() => byId('side-tab-tasks') === null);
		expect(byId('panel-empty')).not.toBeNull();
	});

	it('only one menu is open at a time, and the views button again closes its menu', async () => {
		await page.viewport(1280, 800);
		await open();
		byId('panel-new')!.click();
		await until(() => byId('panel-new-menu') !== null);
		byId('panel-views')!.click();
		await until(() => byId('panel-views-menu') !== null);
		expect(byId('panel-new-menu')).toBeNull();
		byId('panel-views')!.click();
		await until(() => byId('panel-views-menu') === null);
	});
});

describe('the strip', () => {
	it('the tabs are one tab stop: Right moves between them, Delete closes the one in hand', async () => {
		await page.viewport(1280, 800);
		sidePanel.show('tasks');
		sidePanel.show('logs');
		await open();

		const tabs = () => [...byId('side-tabs')!.querySelectorAll<HTMLElement>('[role="tab"]')];

		expect(tabs().map((t) => t.dataset.testid)).toEqual(['side-tab-tasks', 'side-tab-logs']);
		expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0]);
		tabs()[1].focus();
		tabs()[1].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
		expect(document.activeElement).toBe(tabs()[0]);
		tabs()[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Delete' }));
		// the focus went to the tab beside it before the tab went: never to the page
		expect(document.activeElement?.getAttribute('data-testid')).toBe('side-tab-logs');
		await until(() => tabs().length === 1);
		expect(sidePanel.activeId).toBe('view:logs');
		expect(document.activeElement?.getAttribute('role')).toBe('tab');
	});

	it('browser pages of the desktop app are tabs, closing one closes it there too', async () => {
		await page.viewport(1280, 800);
		pages = [{ tab: 1, title: 'First page', url: 'https://example.test/1' }, { tab: 2, title: 'Second page', url: 'https://example.test/2' }];
		sidePanel.show('browser');
		await open();
		await until(() => document.querySelectorAll('[data-testid="side-tab-browser"]').length === 2);

		expect(panelBrowser.tabs).toHaveLength(2);
		expect([...document.querySelectorAll('[data-testid="side-tab-browser"]')].map((t) => t.textContent?.trim())).toEqual(['First page', 'Second page']);
		document.querySelectorAll<HTMLElement>('[data-testid="side-tab-close"]')[1].click();
		await until(() => calls.some((c) => c.action === 'close' && c.args.tab === 2));
		await until(() => document.querySelectorAll('[data-testid="side-tab-browser"]').length === 1);
	});

	it('under 1024 px the tabs are one button with their count, and the list opens under the strip with 44 px rows', async () => {
		await page.viewport(800, 900);
		sidePanel.show('tasks');
		sidePanel.show('logs');
		await open();

		expect(byId('side-tabs')).toBeNull();
		expect(byId('side-tabs-button')!.textContent).toMatch(/Logs\s*2/);
		byId('side-tabs-button')!.click();
		await until(() => byId('side-tabs-menu') !== null);
		expect(byId('side-tabs-menu')!.querySelectorAll('[data-testid="side-tab-row"]')).toHaveLength(2);

		for (const id of ['panel-new', 'panel-views', 'side-panel-maximize', 'side-panel-close']) expect(byId(id)!.getBoundingClientRect().height, id).toBeGreaterThanOrEqual(44);

		for (const row of byId('side-tabs-menu')!.querySelectorAll('[data-testid="side-tab-row"]')) expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);

		document.querySelector<HTMLElement>('[data-tab="view:tasks"]')!.click();
		await until(() => byId('side-tabs-menu') === null);
		expect(sidePanel.activeId).toBe('view:tasks');
	});

	it('under 1024 px closing the last tab from the list closes the list too (no empty box under the strip)', async () => {
		await page.viewport(800, 900);
		sidePanel.show('tasks');
		await open();
		byId('side-tabs-button')!.click();
		await until(() => byId('side-tabs-menu') !== null);
		byId('side-tabs-menu')!.querySelector<HTMLElement>('[aria-label^="Close "]')!.click();
		await until(() => byId('side-tabs-menu') === null);
		expect(byId('panel-empty')).not.toBeNull();
	});
});

describe('menus: keyboard, outside clicks, one at a time, roles', () => {
	it('Down opens a menu from its button, and every menu closes on a press outside it', async () => {
		await page.viewport(1280, 800);
		await open();

		for (const [button, menu] of [['panel-new', 'panel-new-menu'], ['panel-views', 'panel-views-menu']]) {
			byId(button)!.focus();
			byId(button)!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
			await until(() => byId(menu) !== null);
			document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
			await until(() => byId(menu) === null);
		}
	});

	it('a press inside the menu or on its own button does not close it first (the button toggles it itself)', async () => {
		await page.viewport(1280, 800);
		await open();
		byId('panel-new')!.click();
		await until(() => byId('panel-new-menu') !== null);
		byId('panel-new-menu')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		byId('panel-new')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await new Promise((r) => setTimeout(r, 100));
		expect(byId('panel-new-menu')).not.toBeNull();
	});

	it('an open menu closes when another chat comes on screen', async () => {
		await page.viewport(1280, 800);
		await open();
		byId('panel-views')!.click();
		await until(() => byId('panel-views-menu') !== null);
		sidePanel.showingChat(`other-${chatCount}`);
		await until(() => byId('panel-views-menu') === null);
	});

	it('the tabs are tabs of one tabpanel (aria-controls), and the narrow list is a group of buttons, not a menu', async () => {
		await page.viewport(1280, 800);
		sidePanel.show('tasks');
		await open();
		expect(byId('side-tab-tasks')!.getAttribute('aria-controls')).toBe('side-content');
		expect(byId('side-content')!.getAttribute('role')).toBe('tabpanel');
		expect(byId('side-content')!.id).toBe('side-content');
		sidePanel.close();
	});

	it('under 1024 px the list is not a menu and has no tabpanel role (there is no tablist)', async () => {
		await page.viewport(800, 900);
		sidePanel.show('tasks');
		await open();
		byId('side-tabs-button')!.click();
		await until(() => byId('side-tabs-menu') !== null);
		expect(byId('side-tabs-menu')!.getAttribute('role')).toBe('group');
		expect(byId('side-tabs-menu')!.querySelector('[role="menuitemradio"], [role="menuitem"]')).toBeNull();
		expect(byId('side-tabs-button')!.getAttribute('aria-controls')).toBe('side-tabs-menu');
		expect(byId('side-content')!.getAttribute('role')).toBeNull();
	});
});

