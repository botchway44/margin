// The live browser's bar and its ask toolbar (docs/plans/browser-top-bar.md), in a real browser, with a fake desktop bridge (the real app is in
// desktop/test/ask-browser.mjs and desktop/test/browser-top-bar.mjs): the two rows, the arrow button that opens the toolbar (pick mode on), a frozen page with Area and its
// words, Add to chat with nothing picked (the page's words), Done, the password rule. Selected words has no button: it is the key and the right-click item (desktop/test/ask-browser.mjs).
import '../../src/app.css';
import LiveBrowser from '#lib/components/app/side-panel/LiveBrowser.svelte';
import { panelBrowser } from '#lib/stores/panel-browser.svelte.ts';
import { panelMenu } from '#lib/stores/panel-menu.svelte.ts';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import type { AskItem } from '#lib/types/index.ts';
import { toast } from 'svelte-sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const added = vi.hoisted<AskItem[]>(() => []);

vi.mock('#lib/services/ask.service.ts', () => ({
	addAskItem: async (item: AskItem) => {
		added.push(item);

		return true;
	},
	currentAskKey: () => 'chat-1',
	proposeAskItem: (item: AskItem) => {
		added.push(item);

		return true;
	}
}));

interface Call {
	action: string;
	args: Record<string, unknown>;
}

let calls: Call[] = [];
let overlayCallback: ((event: object) => void) | null = null;
let answers: Record<string, Record<string, unknown>> = {};

function png(): string {
	const canvas = document.createElement('canvas');

	canvas.width = 400;
	canvas.height = 300;

	const ctx = canvas.getContext('2d')!;

	ctx.fillStyle = '#ddd';
	ctx.fillRect(0, 0, 400, 300);

	return canvas.toDataURL('image/png').split(',')[1];
}

const PAGE = { active: 1, canGoBack: false, canGoForward: false, ok: true, tabs: [{ tab: 1, title: 'Quarterly report', url: 'https://example.test/report' }] };
const FROZEN = () => ({ cssHeight: 300, cssWidth: 400, cut: false, height: 300, mode: 'viewport', ok: true, png: png(), selection: '', title: 'Quarterly report', url: 'https://example.test/report', width: 400 });

beforeEach(() => {
	added.length = 0;
	calls = [];
	answers = {
		askSelection: { ok: true, text: 'Total 1,240.00', title: 'Quarterly report', url: 'https://example.test/report' },
		logins: { logins: [], ok: true },
		marksContext: { marks: [{ id: 'ask', text: 'Total 1,240.00' }], ok: true },
		markupCapture: FROZEN(),
		tabs: PAGE
	};
	Object.defineProperty(window, 'desktop', {
		configurable: true,
		value: {
			browser: {
				run: async (action: string, args: Record<string, unknown> = {}) => {
					calls.push({ action, args });

					return answers[action] ?? { ok: true };
				}
			},
			// the desktop app's overlay (the toolbar and the comment box are native views of its own): what the person does in them arrives here
			onAskOverlay: (callback: (event: object) => void) => {
				overlayCallback = callback;

				return () => {
					if (overlayCallback === callback) overlayCallback = null;
				};
			}
		}
	});
});

afterEach(() => {
	overlayCallback = null;
	Reflect.deleteProperty(window, 'desktop');
});

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const count = (action: string) => calls.filter((c) => c.action === action).length;

async function until(check: () => boolean, ms = 15_000): Promise<void> {
	const end = Date.now() + ms;

	while (!check()) {
		if (Date.now() > end) throw new Error('timed out: ' + document.body.innerText.slice(0, 400));

		await new Promise((r) => setTimeout(r, 40));
	}
}

async function open() {
	render(LiveBrowser);
	await until(() => !byId('ask-browser')?.hasAttribute('disabled') && byId('ask-browser') !== null);
}

interface OverlayState {
	toolbar: { on: boolean; picking: boolean; pending: boolean; ready: boolean; tool: string; colour: number; hint: string };
	comment: { id: string; mode: string; n: number; label: string; preview: string; value: string } | null;
}

/** what the page last asked the desktop app's overlay to show (the toolbar and the comment box are native views: this page only says what they show) */
const overlayState = (): OverlayState | null => {
	const last = [...calls].reverse().find((c) => c.action === 'overlaySet');
	const state = last?.args.state;

	return state && typeof state === 'object' && 'toolbar' in state ? (state as OverlayState) : null;
};
const toolbarOn = () => overlayState()?.toolbar.on === true;
/** the person did something in the overlay: the desktop app sends the page this message (checked again by the page) */
const fromOverlay = (event: object) => overlayCallback?.(event);
const TOOL_NAMES: Record<string, string> = { 'ask-picture-whole': 'add', 'ask-tool-area': 'area', 'ask-tool-draw': 'draw', 'ask-tool-select': 'select', 'ask-tool-text': 'text' };

/** the arrow button opens the toolbar (once), then the named tool of it is pressed (as the overlay's message) */
async function chooseTool(testid: string) {
	if (!toolbarOn()) {
		byId('ask-browser')!.click();
		await until(() => toolbarOn());
	}

	fromOverlay({ name: TOOL_NAMES[testid], type: 'tool' });
}

describe('the bar: two rows, one decision at a time', () => {
	const TABS = { ...PAGE, tabs: [...PAGE.tabs, { tab: 2, title: 'Other page', url: 'https://example.test/other' }] };

	it('wide: one controls row that ends with the arrow button and More (no key icon), no tabs row (the pages are tabs of the panel strip), and no Ask row or Signed-in sites text', async () => {
		await page.viewport(1280, 800);
		answers.tabs = TABS;
		answers.logins = { ok: true, sites: [{ cookies: 2, hosts: 1, newest: 0, site: 'a.test' }, { cookies: 1, hosts: 1, newest: 0, site: 'b.test' }] };
		await open();
		expect(byId('live-chrome')!.getAttribute('data-layout')).toBe('wide');
		expect(byId('live-tabs')).toBeNull();
		expect(byId('live-tabs-row')).toBeNull();
		expect(byId('live-nav-row')).not.toBeNull();
		expect(byId('live-actions')).toBeNull();
		expect(byId('live-chrome')!.textContent).not.toMatch(/Signed-in sites/);
		expect(byId('live-chrome')!.textContent?.trim()).not.toMatch(/(^|\s)Ask(\s|$)/);
		expect(byId('signins-link')).toBeNull();
		expect(byId('signins-count')).toBeNull();
		expect([...document.querySelectorAll<HTMLElement>('[aria-label="Page tools"] [data-roving]')].map((e) => e.dataset.testid)).toEqual(['ask-browser', 'live-more']);
		expect(byId('ask-browser')!.getAttribute('aria-label')).toBe('Ask about this page');
		expect(byId('live-bookmark')!.closest('[data-testid="live-address-box"]')).not.toBeNull();
	});

	it('a blank tab that was just opened puts the cursor in the address box', async () => {
		await page.viewport(1280, 800);
		await open();
		panelBrowser.focusAddress = true;
		await until(() => document.activeElement === byId('live-address'));
		expect(panelBrowser.focusAddress).toBe(false);
	});

	it('the two groups each have one tab stop, and Right walks past a disabled Back', async () => {
		await page.viewport(1280, 800);
		await open();

		const nav = document.querySelector<HTMLElement>('[aria-label="Navigation"]')!;
		const tools = document.querySelector<HTMLElement>('[aria-label="Page tools"]')!;

		for (const group of [nav, tools]) expect([...group.querySelectorAll<HTMLElement>('[data-roving]')].filter((el) => el.tabIndex === 0)).toHaveLength(1);

		expect(byId('live-back')!.tabIndex).toBe(-1);
		expect(byId('live-reload')!.tabIndex).toBe(0);
		expect(byId('ask-browser')!.tabIndex).toBe(0);
		byId('ask-browser')!.focus();
		byId('ask-browser')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
		expect(document.activeElement).toBe(byId('live-more'));
	});

	it('More holds Bookmarks and Downloads, one list at a time; Bookmarks opens its own list with a way back', async () => {
		await page.viewport(1280, 800);
		await open();
		byId('live-bookmark')!.click();
		byId('live-more')!.click();
		await until(() => byId('live-more-menu') !== null);

		expect(byId('live-more')!.getAttribute('aria-expanded')).toBe('true');
		expect(byId('live-more-bookmarks')).not.toBeNull();
		expect(byId('live-more-downloads')).not.toBeNull();
		expect(byId('live-more-forward')).toBeNull();
		expect(byId('bookmark')).toBeNull();
		byId('live-more-bookmarks')!.click();
		await until(() => byId('bookmark') !== null);
		expect(byId('bookmark')!.textContent).toMatch(/Quarterly report/);
		expect(byId('live-more-downloads')).toBeNull();
		byId('live-more-menu')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
		await until(() => byId('live-more-downloads') !== null);
		byId('live-more-menu')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
		await until(() => byId('live-more-menu') === null);
		expect(document.activeElement).toBe(byId('live-more'));
	});

	it('a narrow panel puts Forward into More; the sign-ins row is in More at every width, with the live count', async () => {
		await page.viewport(1280, 800);
		answers.logins = { ok: true, sites: [{ cookies: 2, hosts: 1, newest: 0, site: 'a.test' }, { cookies: 1, hosts: 1, newest: 0, site: 'b.test' }] };
		await open();

		const chrome = byId('live-chrome')!;

		// wide panel: Forward is in the bar, the sign-ins are in More, last
		expect(byId('live-forward')).not.toBeNull();
		byId('live-more')!.click();
		await until(() => byId('live-more-signins')?.textContent?.trim() === 'Signed-in sites (2)');

		const rows = [...byId('live-more-menu')!.querySelectorAll('[role="menuitem"]')].map((r) => r.getAttribute('data-testid'));

		expect(rows).toEqual(['live-more-bookmarks', 'live-more-downloads', 'live-more-hidden', 'live-more-signins']);
		byId('live-more')!.click();
		await until(() => byId('live-more-menu') === null);

		chrome.style.width = '400px';
		await until(() => byId('live-forward') === null);
		byId('live-more')!.click();
		await until(() => byId('live-more-forward') !== null);

		const narrow = [...byId('live-more-menu')!.querySelectorAll('[role="menuitem"]')].map((r) => r.getAttribute('data-testid'));

		expect(narrow).toEqual(['live-more-forward', 'live-more-bookmarks', 'live-more-downloads', 'live-more-hidden', 'live-more-signins']);
	});

	it('under 1024 px: one row of 44 px buttons (the tabs are in the panel strip, not here)', async () => {
		await page.viewport(800, 900);
		answers.tabs = TABS;
		await open();

		expect(byId('live-chrome')!.getAttribute('data-layout')).toBe('compact');
		expect(byId('live-tabs')).toBeNull();
		expect(byId('live-tabs-button')).toBeNull();

		for (const id of ['live-back', 'live-reload', 'ask-browser', 'live-more']) expect(byId(id)!.getBoundingClientRect().height, id).toBeGreaterThanOrEqual(44);
	});

	it('Hidden browser is a row of More, and choosing it asks for the pictures in the tab\'s place', async () => {
		await page.viewport(1280, 800);
		await open();
		byId('live-more')!.click();
		await until(() => byId('live-more-hidden') !== null);
		byId('live-more-hidden')!.click();
		await until(() => sidePanel.hiddenBrowser);
		sidePanel.hiddenBrowser = false;
	});
});

describe('menus and lists keep to the bar', () => {
	it('a bookmark is removed from the keyboard with Delete', async () => {
		await page.viewport(1280, 800);
		await open();

		// the list is kept in storage between tests: star the page only when it is not kept already
		if (byId('live-bookmark')!.getAttribute('aria-pressed') !== 'true') byId('live-bookmark')!.click();

		byId('live-more')!.click();
		await until(() => byId('live-more-bookmarks') !== null);
		byId('live-more-bookmarks')!.click();
		await until(() => byId('bookmark') !== null);
		byId('bookmark')!.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Delete' }));
		await until(() => byId('bookmark') === null);
	});

	it('opening the toolbar changes nothing in the page: there is no strip under the page, the area keeps its rectangle (the toolbar and its menus are the desktop app\'s own overlay)', async () => {
		await page.viewport(1280, 800);
		await open();

		const before = byId('live-area')!.getBoundingClientRect().toJSON();

		byId('ask-browser')!.click();
		await until(() => toolbarOn());
		await new Promise((r) => setTimeout(r, 200));

		expect(byId('ask-live-strip')).toBeNull();
		expect(byId('ask-pick-bar')).toBeNull();
		expect(byId('live-area')!.getBoundingClientRect().toJSON()).toEqual(before);
		expect(overlayState()!.toolbar.tool).toBe('select');
	});
});

describe('the arrow button is one dark rounded square, never pale', () => {
	const channels = (css: string) => (css.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
	const dark = (css: string) => Math.max(...channels(css)) < 90;

	it('is dark at rest, pressed and hovered, with a blue arrow (the toolbar\'s own colours), at a wide and a compact width', async () => {
		for (const width of [1280, 800]) {
			await page.viewport(width, 800);
			render(LiveBrowser);
			await until(() => byId('ask-browser') !== null && !byId('ask-browser')!.hasAttribute('disabled'));

			const button = byId('ask-browser')!;

			expect(dark(getComputedStyle(button).backgroundColor), `rest ${width}`).toBe(true);
			expect(getComputedStyle(button).borderRadius).not.toBe('0px');
			await page.elementLocator(button).hover();
			expect(dark(getComputedStyle(button).backgroundColor), `hover ${width}`).toBe(true);
			button.click();
			await until(() => button.getAttribute('aria-pressed') === 'true');
			expect(dark(getComputedStyle(button).backgroundColor), `pressed ${width}`).toBe(true);

			const icon = button.querySelector('svg')!;

			expect(channels(getComputedStyle(icon).color)[2], 'blue channel dominates').toBeGreaterThan(channels(getComputedStyle(icon).color)[0]);
			document.body.innerHTML = '';
		}
	});
});

describe('the arrow button opens the ask toolbar', () => {
	it('opens the toolbar (the desktop app\'s overlay) with pick mode on, and its X (or Escape: the same message) closes it and gives the focus back to the arrow', async () => {
		await page.viewport(1280, 800);
		await open();
		expect(toolbarOn()).toBe(false);
		byId('ask-browser')!.click();
		await until(() => toolbarOn() && count('pickStart') === 1);

		expect(byId('ask-browser')!.getAttribute('aria-pressed')).toBe('true');
		expect(overlayState()!.toolbar.tool).toBe('select');
		fromOverlay({ name: 'close', type: 'tool' });
		await until(() => !toolbarOn());
		await until(() => count('pickStop') === 1);
		expect(document.activeElement).toBe(byId('ask-browser'));

		byId('ask-browser')!.click();
		await until(() => toolbarOn());
		fromOverlay({ name: 'close', type: 'tool' });
		await until(() => !toolbarOn());
		expect(document.activeElement).toBe(byId('ask-browser'));
	});

	it('messages from the overlay are read again: an unknown tool, a wrong shape, or a comment for another pick is nothing', async () => {
		await page.viewport(1280, 800);
		answers.pickStart = { nonce: 'n', ok: true };
		await open();
		byId('ask-browser')!.click();
		await until(() => toolbarOn());

		const marks = count('markupCapture');

		fromOverlay({ name: 'eval', type: 'tool' });
		fromOverlay({ type: 'tool' });
		fromOverlay({ name: 5, type: 'tool' });
		fromOverlay({ i: 99, type: 'colour' });
		fromOverlay({ id: 'nobody', text: 'x', type: 'submit' });
		fromOverlay({ type: 'nonsense' });
		await new Promise((r) => setTimeout(r, 300));
		expect(count('markupCapture')).toBe(marks);
		expect(added).toHaveLength(0);
		expect(toolbarOn()).toBe(true);
	});

	it('is off on a blank tab', async () => {
		answers.tabs = { ...PAGE, tabs: [{ tab: 1, title: '', url: 'about:blank' }] };
		render(LiveBrowser);
		await until(() => byId('ask-browser') !== null && byId('live-address') !== null);
		await until(() => byId('ask-browser')!.hasAttribute('disabled'));
	});

	it('the toolbar\'s Delete drops a picked block that is waiting for its comment', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		await page.viewport(1280, 800);

		const rest = [{ count: 1, id: 'N-1', kind: 'paragraph', preview: 'Total 1,240.00', type: 'pending' }];

		(window as unknown as { desktop: { browser: { run: (a: string, b?: Record<string, unknown>) => Promise<Record<string, unknown>> } } }).desktop.browser.run = async (action, args = {}) => {
			calls.push({ action, args });

			if (action === 'pickNext') {
				const next = rest.shift();

				if (next) return next;

				await new Promise((r) => setTimeout(r, 150));

				return { type: 'idle' };
			}

			return answers[action] ?? { ok: true };
		};
		await open();
		byId('ask-browser')!.click();
		await until(() => overlayState()?.comment?.mode === 'pending');
		expect(overlayState()!.toolbar.pending).toBe(true);
		fromOverlay({ name: 'trash', type: 'tool' });
		await until(() => count('pickDrop') === 1);
		expect(calls.find((c) => c.action === 'pickDrop')?.args).toMatchObject({ id: 'N-1' });
	});
});

describe('An area of the page', () => {
	it('freezes the page into a picture inside the panel, with Area chosen and a Done button', async () => {
		await open();
		await chooseTool('ask-tool-area');
		await until(() => byId('ask-browser-frozen') !== null && byId('ask-picture-img') !== null);

		expect(count('markupCapture')).toBe(1);
		expect(calls.find((c) => c.action === 'markupCapture')?.args).toMatchObject({ fullPage: false, tab: 1 });
		expect(byId('ask-tool-area')!.getAttribute('aria-pressed')).toBe('true');
		expect(byId('ask-browser-done')).not.toBeNull();
		expect(byId('ask-live-strip')).toBeNull();
	});

	it('Draw and Area stay a still picture (the menu row says so)', async () => {
		await open();
		await chooseTool('ask-tool-area');
		await until(() => byId('ask-browser-frozen') !== null);

		// Area and Draw take a picture of the window (never the whole-page text route), and the menu row says it is a still picture
		expect(calls.find((c) => c.action === 'markupCapture')?.args).toMatchObject({ fullPage: false });
		expect(count('pickWhole')).toBe(0);
	});

	it('Done puts the live page back (released once, placed again), and Escape does the same', async () => {
		await open();

		for (const how of ['button', 'escape'] as const) {
			const before = count('markupRelease');

			await chooseTool('ask-tool-area');
			await until(() => byId('ask-browser-frozen') !== null);

			if (how === 'button') byId('ask-browser-done')!.click();
			else byId('ask-browser-frozen')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));

			await until(() => byId('ask-browser-frozen') === null);
			await until(() => count('markupRelease') > before);
		}
	});

	it('a page with a password box freezes nothing: the lock line and no picture', async () => {
		answers.markupCapture = { ok: false, password: true };
		await open();
		await chooseTool('ask-tool-area');
		await until(() => byId('ask-password-notice') !== null);

		expect(byId('ask-browser-frozen')).toBeNull();
		expect(added).toHaveLength(0);
	});

	it('leaving the tab while frozen unfreezes the page', async () => {
		await open();
		await chooseTool('ask-tool-area');
		await until(() => byId('ask-browser-frozen') !== null);

		const before = count('markupRelease');

		answers.tabs = { ...PAGE, active: 2, tabs: [{ tab: 2, title: 'Other', url: 'https://example.test/other' }] };
		// the panel's strip reads the desktop app's list now and then (stores/panel-browser.svelte.ts); here that read is made by hand
		await panelBrowser.refresh();
		await until(() => byId('ask-browser-frozen') === null, 10_000);
		await until(() => count('markupRelease') > before);
	});

	it('a capture that names no web address (the page cannot be trusted with one) freezes nothing', async () => {
		answers.markupCapture = { ...FROZEN(), url: 'chrome-error://chromewebdata/' };
		await open();
		await chooseTool('ask-tool-area');
		await new Promise((r) => setTimeout(r, 600));

		expect(byId('ask-browser-frozen')).toBeNull();
		expect(added).toHaveLength(0);
	});

	it('an area card names the address and title the capture gave (the tab\'s), with the words the page gave', async () => {
		await open();
		await chooseTool('ask-tool-area');
		await until(() => byId('ask-layer') !== null && byId('ask-picture-img') !== null);
		await new Promise((r) => setTimeout(r, 300));

		const layer = byId('ask-layer')!;
		const r = layer.getBoundingClientRect();
		const at = (fx: number, fy: number) => ({ bubbles: true, button: 0, buttons: 1, clientX: r.left + r.width * fx, clientY: r.top + r.height * fy, isPrimary: true, pointerId: 7, pointerType: 'mouse' });

		layer.dispatchEvent(new PointerEvent('pointerdown', at(0.1, 0.1)));
		layer.dispatchEvent(new PointerEvent('pointermove', at(0.5, 0.5)));
		layer.dispatchEvent(new PointerEvent('pointerup', at(0.6, 0.6)));
		await until(() => added.length === 1);

		expect(added[0]).toMatchObject({ kind: 'area', quote: 'Total 1,240.00', source: { from: 'web', title: 'Quarterly report', where: 'https://example.test/report' } });
		expect(calls.find((c) => c.action === 'marksContext')?.args.marks).toHaveLength(1);
	});
});

describe('Add to chat with nothing picked is the page\'s words, not a picture', () => {
	const WHOLE = { cut: false, ok: true, text: 'Quarterly report\nTotal 1,240.00', title: 'Quarterly report', url: 'https://example.test/report' };

	it('makes a text card of the page words with the tab address and title, and takes no picture', async () => {
		answers.pickWhole = WHOLE;
		await open();
		await chooseTool('ask-picture-whole');
		await until(() => added.length === 1);

		expect(added[0]).toMatchObject({ kind: 'page', quote: 'Quarterly report\nTotal 1,240.00', source: { from: 'web', title: 'Quarterly report', where: 'https://example.test/report' } });
		expect(added[0].picture).toBeUndefined();
		expect(count('markupCapture')).toBe(0);
		expect(byId('ask-browser-frozen')).toBeNull();
	});

	it('a password page gives no card and the lock line', async () => {
		answers.pickWhole = { ok: false, reason: 'password' };
		await open();
		await chooseTool('ask-picture-whole');
		await until(() => byId('ask-password-notice') !== null);

		expect(added).toHaveLength(0);
	});

	it('a page that moved while it answered gives no card and one sentence', async () => {
		answers.pickWhole = { ok: false, reason: 'changed' };
		await open();
		await chooseTool('ask-picture-whole');
		await until(() => byId('ask-browser-note') !== null);

		expect(added).toHaveLength(0);
		expect(byId('ask-browser-note')!.textContent).toMatch(/changed/);
	});
});

describe('Pick sections', () => {
	const PENDING = { count: 1, id: 'N-1', kind: 'paragraph', preview: 'Total 1,240.00', type: 'pending' };
	const PICKED = { cut: false, heading: 'Report > Totals', kind: 'paragraph', ok: true, text: 'Total 1,240.00', title: 'Quarterly report', url: 'https://example.test/report' };

	/** pickNext answers from a queue, then waits (like the real one) */
	function queue(events: Record<string, unknown>[]) {
		const rest = [...events];

		(window as unknown as { desktop: { browser: { run: (a: string, b?: Record<string, unknown>) => Promise<Record<string, unknown>> } } }).desktop.browser.run = async (action, args = {}) => {
			calls.push({ action, args });

			if (action === 'pickNext') {
				const next = rest.shift();

				if (next) return next;

				await new Promise((r) => setTimeout(r, 150));

				return { type: 'idle' };
			}

			return answers[action] ?? { ok: true };
		};
	}

	/** the arrow button opens the toolbar, and pick mode starts with it */
	async function pick() {
		await open();
		byId('ask-browser')!.click();
	}

	it('starts the layer with the arrow button; nothing picked shows ONE hint line on the toolbar (no bottom bar), and the arrow stays pressed (and pressable) while picking', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		queue([]);
		await pick();
		await until(() => overlayState()?.toolbar.picking === true);

		expect(count('pickStart')).toBe(1);
		expect(overlayState()!.comment).toBeNull();
		expect(byId('ask-pick-bar')).toBeNull();
		expect(byId('ask-live-strip')).toBeNull();
		expect(overlayState()!.toolbar.hint).toMatch(/Click a block/);
		expect(byId('ask-browser')!.getAttribute('aria-pressed')).toBe('true');
		expect(byId('ask-browser')!.hasAttribute('disabled')).toBe(false);
	});

	it('the page area keeps ONE rectangle for as long as the toolbar is open: idle, pick pending, after Add (the page is not resized per pick)', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		answers.pickCommit = PICKED;
		queue([PENDING]);
		await open();

		const area = () => JSON.stringify(byId('live-area')!.getBoundingClientRect().toJSON());
		const areaIdle = area();

		byId('ask-browser')!.click();
		await until(() => overlayState()?.comment?.mode === 'pending');
		expect(area(), 'area pending').toBe(areaIdle);
		fromOverlay({ id: 'N-1', text: '', type: 'submit' });
		await until(() => added.length === 1);
		await until(() => overlayState()?.comment === null);
		expect(area(), 'area after Add').toBe(areaIdle);
	});

	it('the hint on the toolbar says how to pick, and no tip is drawn in the chat page (the native page would cover it)', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		queue([]);
		await open();
		byId('ask-browser')!.click();
		await until(() => toolbarOn());
		expect(overlayState()!.toolbar.hint).toMatch(/Click a block on the page to pick it/);
		expect(document.querySelector('[role="tooltip"]')).toBeNull();
	});

	it('a page with a password box starts nothing and shows the lock line', async () => {
		answers.pickStart = { ok: false, reason: 'password' };
		await pick();
		await until(() => byId('ask-password-notice') !== null);

		expect(toolbarOn()).toBe(false);
		// the line says plainly that Ask is off here, and the arrow button is back to off (not left lit)
		expect(byId('ask-password-notice')!.textContent).toMatch(/Ask is off on pages with a password box/);
		expect(byId('ask-browser')!.getAttribute('aria-pressed')).toBe('false');
	});

	it('a pick asks for the comment in Margin own box (the overlay\'s popover); the submit message makes the card with that comment and the pick id; the comment is the typed one', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		answers.pickCommit = PICKED;
		queue([PENDING]);
		await pick();
		await until(() => overlayState()?.comment?.mode === 'pending');

		expect(overlayState()!.comment).toMatchObject({ id: 'N-1', n: 1 });
		fromOverlay({ id: 'N-1', text: 'make this shorter', type: 'submit' });
		await until(() => added.length === 1);

		expect(added[0]).toMatchObject({ at: { heading: 'Report > Totals' }, comment: 'make this shorter', id: 'N-1', kind: 'words', quote: 'Total 1,240.00', source: { from: 'web', title: 'Quarterly report' } });
		expect(calls.find((c) => c.action === 'pickCommit')?.args).toMatchObject({ id: 'N-1' });
	});

	it('an empty comment is allowed: the card is made with no comment', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		answers.pickCommit = PICKED;
		queue([PENDING]);
		await pick();
		await until(() => overlayState()?.comment?.mode === 'pending');
		fromOverlay({ id: 'N-1', text: '', type: 'submit' });
		await until(() => added.length === 1);

		expect(added[0]).toMatchObject({ comment: '', id: 'N-1' });
	});

	it('shows the first words of what will be sent before they go, and says when part was covered', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		queue([PENDING, { note: 'covered', type: 'note' }]);
		await pick();
		await until(() => overlayState()?.comment !== null && overlayState()?.comment !== undefined);

		expect(overlayState()!.comment!.preview).toBe('Total 1,240.00');
		await until(() => byId('ask-browser-note') !== null);
		expect(byId('ask-browser-note')!.textContent).toMatch(/hidden or covered/);
	});

	it('Escape in the comment box (the cancel message) drops the pending pick and makes no card', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		queue([PENDING]);
		await pick();
		await until(() => overlayState()?.comment?.mode === 'pending');
		fromOverlay({ id: 'N-1', type: 'cancel' });
		await until(() => count('pickDrop') === 1);

		expect(added).toHaveLength(0);
		expect(calls.find((c) => c.action === 'pickDrop')?.args).toMatchObject({ id: 'N-1' });
	});

	it('the toolbar X stops picking and removes the layer', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		queue([]);
		await pick();
		await until(() => overlayState()?.toolbar.picking === true);
		fromOverlay({ name: 'close', type: 'tool' });
		await until(() => count('pickStop') === 1);
		await until(() => !toolbarOn());
	});

	it('cancelling a pending pick drops it, keeps pick mode on and the toolbar open', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		queue([PENDING]);
		await pick();
		await until(() => overlayState()?.comment?.mode === 'pending');
		fromOverlay({ id: 'N-1', type: 'cancel' });
		await until(() => count('pickDrop') === 1);
		await until(() => overlayState()?.comment === null);

		expect(overlayState()!.toolbar.picking).toBe(true);
		expect(toolbarOn()).toBe(true);
		expect(count('pickStop')).toBe(0);
	});

	it('a comment message for another pick than the one open is old and is ignored', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		answers.pickCommit = PICKED;
		queue([PENDING]);
		await pick();
		await until(() => overlayState()?.comment?.mode === 'pending');
		fromOverlay({ id: 'N-9', text: 'late', type: 'submit' });
		fromOverlay({ id: 'N-9', type: 'cancel' });
		await new Promise((r) => setTimeout(r, 300));

		expect(added).toHaveLength(0);
		expect(count('pickDrop')).toBe(0);
		expect(overlayState()!.comment!.id).toBe('N-1');
	});

	it('a password box that appears mid-pick ends the mode with the lock line and no card', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		queue([{ type: 'password' }]);
		await pick();
		await until(() => byId('ask-password-notice') !== null);

		expect(overlayState()!.toolbar.on).toBe(false);
		expect(added).toHaveLength(0);
	});

	it('the page keeps removing the picker: pick mode ends and says so', async () => {
		answers.pickStart = { nonce: 'n', ok: true };
		queue([{ type: 'ended', why: 'removed' }]);
		await pick();
		await until(() => byId('ask-browser-note') !== null);

		expect(byId('ask-browser-note')!.textContent).toMatch(/keeps removing the picker/);
		expect(toolbarOn()).toBe(false);
	});
});

describe('marks on a frozen page never come back onto another page', () => {
	/** the toasts the pill raised: their words and, when there is one, the action */
	function toasts() {
		return vi.spyOn(toast, 'info');
	}

	async function freezeAndDraw() {
		await open();
		await chooseTool('ask-tool-area');
		await until(() => byId('ask-browser-frozen') !== null && byId('ask-layer') !== null);

		const layer = byId('ask-layer')!;
		const r = layer.getBoundingClientRect();
		const fire = (type: string, x: number, y: number) => layer.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: r.left + x, clientY: r.top + y, isPrimary: true, pointerId: 1, pointerType: 'mouse' }));

		byId('ask-tool-draw')!.click();
		await until(() => byId('ask-layer') !== null);
		fire('pointerdown', 20, 20);
		fire('pointermove', 60, 60);
		fire('pointerup', 100, 100);
		await until(() => document.querySelectorAll('[data-live-stroke]').length === 1);
	}

	it('Done offers an Undo that freezes the SAME page again and puts the marks back', async () => {
		const spy = toasts();

		await freezeAndDraw();
		byId('ask-browser-done')!.click();
		await until(() => byId('ask-browser-frozen') === null);

		const offered = spy.mock.calls.find((c) => /not added/.test(String(c[0])));
		const action = (offered?.[1] as { action?: { onClick: () => void } } | undefined)?.action;

		expect(action).toBeDefined();
		action!.onClick();
		await until(() => byId('ask-browser-frozen') !== null);
		await until(() => document.querySelectorAll('[data-live-stroke]').length === 1);
		spy.mockRestore();
	});

	it('after leaving for another tab there is no Undo, and a new page never gets the old marks', async () => {
		const spy = toasts();

		await freezeAndDraw();
		answers.tabs = { ...PAGE, active: 2, tabs: [{ tab: 2, title: 'Other', url: 'https://example.test/other' }] };
		// the panel's strip reads the desktop app's list now and then (stores/panel-browser.svelte.ts); here that read is made by hand
		await panelBrowser.refresh();
		await until(() => byId('ask-browser-frozen') === null, 10_000);

		const dropped = spy.mock.calls.find((c) => /dropped/.test(String(c[0])));

		expect(dropped, 'a line says the marks were dropped').toBeDefined();
		expect((dropped?.[1] as { action?: unknown } | undefined)?.action, 'and offers no Undo').toBeUndefined();

		// a new freeze of the new page starts clean
		const before = count('markupCapture');

		await chooseTool('ask-tool-area');
		await until(() => count('markupCapture') > before && byId('ask-browser-frozen') !== null);
		expect(document.querySelectorAll('[data-live-stroke]').length).toBe(0);
		spy.mockRestore();
	});

	it('when the page changed under the picture there is no Undo either', async () => {
		const spy = toasts();

		await freezeAndDraw();
		byId('ask-tool-select')!.click();
		answers.marksContext = { error: 'The page changed while it was being captured', ok: false, reason: 'changed' };
		// with marks the button adds them (a card from marks asks the page for its words); the page says it changed
		byId('ask-draw-add')!.click();
		await until(() => byId('ask-browser-frozen') === null, 10_000);
		await until(() => byId('ask-browser-note') !== null);

		const offered = spy.mock.calls.filter((c) => /dropped|not added/.test(String(c[0])));

		for (const c of offered) expect((c[1] as { action?: unknown } | undefined)?.action).toBeUndefined();
		spy.mockRestore();
	});

	it('Undo after Done, once another tab is the one on screen, brings nothing onto it', async () => {
		const spy = toasts();

		await freezeAndDraw();
		byId('ask-browser-done')!.click();
		await until(() => byId('ask-browser-frozen') === null);

		const action = (spy.mock.calls.find((c) => /not added/.test(String(c[0])))?.[1] as { action?: { onClick: () => void } } | undefined)?.action;

		answers.tabs = { ...PAGE, active: 2, tabs: [{ tab: 2, title: 'Other', url: 'https://example.test/other' }] };
		// the panel's strip reads the desktop app's list now and then (stores/panel-browser.svelte.ts); here that read is made by hand
		await panelBrowser.refresh();
		await new Promise((r) => setTimeout(r, 1500));

		const before = count('markupCapture');

		action!.onClick();
		await new Promise((r) => setTimeout(r, 400));
		expect(count('markupCapture'), 'the other tab was not frozen').toBe(before);
		expect(byId('ask-browser-frozen')).toBeNull();
		spy.mockRestore();
	});
});

describe('the panel strip\'s menus and the page', () => {
	const dataUrl = () => `data:image/png;base64,${png()}`;
	const box = () => byId('live-area')!.getBoundingClientRect().toJSON();

	it('a menu of the strip floats: the page becomes a still and steps aside, the area keeps its rectangle, and the page is placed again when the menu closes', async () => {
		await page.viewport(1280, 800);
		answers.freezeFrame = { height: 300, ok: true, url: dataUrl(), width: 400 };
		await open();

		const rect = box();
		const asked = count('freezeFrame');
		const undocked = count('undock');

		panelMenu.set('new');
		await until(() => count('freezeFrame') > asked && count('undock') > undocked);
		await until(() => byId('live-menu-still') !== null);
		expect(box(), 'a menu pushes nothing').toEqual(rect);

		const docks = count('dock');

		panelMenu.set(null);
		await until(() => byId('live-menu-still') === null);
		expect(count('dock'), 'the page is placed again').toBeGreaterThan(docks);
		expect(box()).toEqual(rect);
	});

	it('the three-dots menu floats the same way, and a press outside it closes it', async () => {
		await page.viewport(1280, 800);
		answers.freezeFrame = { height: 300, ok: true, url: dataUrl(), width: 400 };
		await open();

		const rect = box();

		byId('live-more')!.click();
		await until(() => byId('live-more-menu') !== null && byId('live-menu-still') !== null);
		expect(box()).toEqual(rect);
		expect(getComputedStyle(byId('live-more-menu')!).position).toBe('absolute');
		document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await until(() => byId('live-more-menu') === null && byId('live-menu-still') === null);
	});

	it('with no picture to be had the page is hidden only while the menu is open, and a line says so', async () => {
		await page.viewport(1280, 800);
		answers.freezeFrame = { error: 'busy', ok: false };
		await open();
		panelMenu.set('views');
		await until(() => byId('live-menu-hidden') !== null);
		expect(byId('live-menu-still')).toBeNull();
		panelMenu.set(null);
		await until(() => byId('live-menu-hidden') === null);
	});

	it('the page changing under an open menu (another tab on show) drops the still and says the page is hidden', async () => {
		await page.viewport(1280, 800);
		answers.freezeFrame = { height: 300, ok: true, url: dataUrl(), width: 400 };
		await open();
		byId('live-more')!.click();
		await until(() => byId('live-menu-still') !== null);
		answers.tabs = { ...PAGE, active: 2, tabs: [{ tab: 2, title: 'Other', url: 'https://example.test/other' }] };
		await panelBrowser.refresh();
		await until(() => byId('live-menu-still') === null && byId('live-menu-hidden') !== null);
		document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await until(() => byId('live-menu-hidden') === null);
	});

	it('a menu that opens when the earlier dock was refused still sends the page aside (the native page must never stay over a menu)', async () => {
		await page.viewport(1280, 800);
		answers.freezeFrame = { height: 300, ok: true, url: dataUrl(), width: 400 };
		answers.dock = { error: 'refused', ok: false };
		await open();
		await new Promise((r) => setTimeout(r, 300));

		const undocked = count('undock');

		panelMenu.set('new');
		await until(() => count('undock') > undocked);
		panelMenu.set(null);
		delete answers.dock;
	});

	it('one menu at a time: the three-dots menu closes when a strip menu opens, and a strip menu closes when it opens', async () => {
		await page.viewport(1280, 800);
		await open();
		byId('live-more')!.click();
		await until(() => byId('live-more-menu') !== null);
		panelMenu.set('views');
		await until(() => byId('live-more-menu') === null);
		byId('live-more')!.click();
		await until(() => byId('live-more-menu') !== null);
		expect(panelMenu.open).toBeNull();
		panelMenu.set(null);
	});
});

