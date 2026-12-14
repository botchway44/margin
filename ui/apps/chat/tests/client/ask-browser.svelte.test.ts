// Select and ask S4 (docs/plans/select-and-ask.md 3.8) on the live browser's toolbar, in a real browser, with a fake desktop bridge (the real app is in
// desktop/test/ask-browser.mjs): one Ask menu replaces Mark up, its three rows, words, a frozen page with Area and its words, Done, the password rule.
import '../../src/app.css';
import LiveBrowser from '#lib/components/app/side-panel/LiveBrowser.svelte';
import type { AskItem } from '#lib/types/index.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { toast } from 'svelte-sonner';

const added = vi.hoisted<AskItem[]>(() => []);

vi.mock('#lib/services/ask.service.ts', () => ({
	addAskItem: async (item: AskItem) => {
		added.push(item);

		return true;
	}
}));

interface Call {
	action: string;
	args: Record<string, unknown>;
}

let calls: Call[] = [];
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

const PAGE = { ok: true, tabs: [{ tab: 1, title: 'Quarterly report', url: 'https://example.test/report' }], active: 1, canGoBack: false, canGoForward: false };
const FROZEN = () => ({ cssHeight: 300, cssWidth: 400, cut: false, height: 300, mode: 'viewport', ok: true, png: png(), selection: '', title: 'Quarterly report', url: 'https://example.test/report', width: 400 });

beforeEach(() => {
	added.length = 0;
	calls = [];
	answers = {
		askSelection: { ok: true, text: 'Total 1,240.00', title: 'Quarterly report', url: 'https://example.test/report' },
		logins: { ok: true, logins: [] },
		markupCapture: FROZEN(),
		marksContext: { marks: [{ id: 'ask', text: 'Total 1,240.00' }], ok: true },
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
			}
		}
	});
});

afterEach(() => {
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

describe('the Ask menu replaces Mark up', () => {
	it('is one button with three rows, each a label and one short line, and the two Mark up buttons are gone', async () => {
		await open();

		expect(byId('markup-browser')).toBeNull();
		expect(byId('markup-browser-whole')).toBeNull();
		expect(byId('ask-menu')).toBeNull();

		byId('ask-browser')!.click();
		await until(() => byId('ask-menu') !== null);

		const rows = ['ask-menu-words', 'ask-menu-area', 'ask-menu-page'].map((id) => byId(id)!);

		expect(rows.map((r) => r.querySelector('[data-testid="ask-menu-label"]')?.textContent?.trim())).toEqual(['Selected words', 'An area of the page', 'This whole page']);
		expect(rows.map((r) => r.querySelector('[data-testid="ask-menu-line"]')?.textContent?.trim())).toEqual(['What you selected on this page', 'Drag a box or draw on a still picture', 'A picture of the whole page']);
		expect(byId('ask-browser')!.getAttribute('aria-expanded')).toBe('true');
		expect(rows.every((r) => r.getAttribute('role') === 'menuitem')).toBe(true);
	});

	it('Escape closes it and nothing was asked of the page', async () => {
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu') !== null);
		byId('ask-menu')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
		await until(() => byId('ask-menu') === null);

		expect(count('askSelection')).toBe(0);
		expect(count('markupCapture')).toBe(0);
	});
});

describe('Selected words', () => {
	it('asks the desktop app, makes one web card with the page\'s own address and title, and closes the menu', async () => {
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-words') !== null);
		byId('ask-menu-words')!.click();
		await until(() => added.length === 1);

		expect(added[0]).toMatchObject({ kind: 'words', quote: 'Total 1,240.00', source: { from: 'web', title: 'Quarterly report', where: 'https://example.test/report' } });
		expect(count('askSelection')).toBe(1);
		await until(() => byId('ask-menu') === null);
		expect(count('markupCapture')).toBe(0);
	});

	it('a password page gives no card and the calm lock line', async () => {
		answers.askSelection = { ok: false, reason: 'password' };
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-words') !== null);
		byId('ask-menu-words')!.click();
		await until(() => byId('ask-password-notice') !== null);

		expect(added).toHaveLength(0);
		expect(byId('ask-password-notice')!.textContent).toMatch(/password box/);
	});

	it('nothing selected says so and adds nothing', async () => {
		answers.askSelection = { ok: false, reason: 'empty' };
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-words') !== null);
		byId('ask-menu-words')!.click();
		await until(() => count('askSelection') === 1);
		await new Promise((r) => setTimeout(r, 200));

		expect(added).toHaveLength(0);
	});
});

describe('An area of the page', () => {
	it('freezes the page into a picture inside the panel, with Area chosen and a Done button', async () => {
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-area') !== null);
		byId('ask-menu-area')!.click();
		await until(() => byId('ask-browser-frozen') !== null && byId('ask-picture-img') !== null);

		expect(count('markupCapture')).toBe(1);
		expect(calls.find((c) => c.action === 'markupCapture')?.args).toMatchObject({ fullPage: false, tab: 1 });
		expect(byId('ask-tool-area')!.getAttribute('aria-pressed')).toBe('true');
		expect(byId('ask-browser-done')).not.toBeNull();
		expect(byId('ask-menu')).toBeNull();
	});

	it('the whole page asks for the full page and opens on Select', async () => {
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-page') !== null);
		byId('ask-menu-page')!.click();
		await until(() => byId('ask-browser-frozen') !== null);

		expect(calls.find((c) => c.action === 'markupCapture')?.args).toMatchObject({ fullPage: true });
		expect(byId('ask-tool-select')!.getAttribute('aria-pressed')).toBe('true');
		expect(document.querySelector('[data-tip="ask-picture-whole"]')!.textContent).toMatch(/whole page/i);
	});

	it('Ask about this whole page asks the page for ALL its words and makes a page card with a picture', async () => {
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-page') !== null);
		byId('ask-menu-page')!.click();
		await until(() => byId('ask-picture-img') !== null && !byId('ask-picture-whole')!.hasAttribute('disabled'));
		await new Promise((r) => setTimeout(r, 300));
		byId('ask-picture-whole')!.click();
		await until(() => added.length === 1);

		expect(added[0]).toMatchObject({ kind: 'page', quote: 'Total 1,240.00', source: { from: 'web', where: 'https://example.test/report' } });
		expect(added[0].picture?.url).toMatch(/^data:image\/png/);

		const ask = calls.find((c) => c.action === 'marksContext');

		expect(ask?.args).toMatchObject({ max: 4000, origin: 'viewport', tab: 1 });
		expect(ask?.args.marks).toEqual([{ h: 300, id: 'ask', kind: 'box', w: 400, x: 0, y: 0 }]);
	});

	it('a password box that shows up after the picture was taken: no card, the lock line', async () => {
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-page') !== null);
		byId('ask-menu-page')!.click();
		await until(() => byId('ask-picture-img') !== null && !byId('ask-picture-whole')!.hasAttribute('disabled'));
		answers.marksContext = { ok: true, password: true, marks: [] };
		await new Promise((r) => setTimeout(r, 300));
		byId('ask-picture-whole')!.click();
		await until(() => byId('ask-password-notice') !== null);

		expect(added).toHaveLength(0);
	});

	it('Done puts the live page back (released once, placed again), and Escape does the same', async () => {
		await open();

		for (const how of ['button', 'escape'] as const) {
			const before = count('markupRelease');

			byId('ask-browser')!.click();
			await until(() => byId('ask-menu-area') !== null);
			byId('ask-menu-area')!.click();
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
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-area') !== null);
		byId('ask-menu-area')!.click();
		await until(() => byId('ask-password-notice') !== null);

		expect(byId('ask-browser-frozen')).toBeNull();
		expect(added).toHaveLength(0);
	});

	it('leaving the tab while frozen unfreezes the page', async () => {
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-area') !== null);
		byId('ask-menu-area')!.click();
		await until(() => byId('ask-browser-frozen') !== null);

		const before = count('markupRelease');

		answers.tabs = { ...PAGE, tabs: [{ tab: 2, title: 'Other', url: 'https://example.test/other' }], active: 2 };
		await until(() => byId('ask-browser-frozen') === null, 10_000);
		await until(() => count('markupRelease') > before);
	});

	it('a page that moved after the picture was taken: no card, the picture goes away, and one sentence says why', async () => {
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-page') !== null);
		byId('ask-menu-page')!.click();
		await until(() => byId('ask-picture-img') !== null && !byId('ask-picture-whole')!.hasAttribute('disabled'));
		answers.marksContext = { error: 'The page changed while it was being captured', ok: false, reason: 'changed' };
		await new Promise((r) => setTimeout(r, 300));

		const before = count('markupRelease');

		byId('ask-picture-whole')!.click();
		await until(() => byId('ask-browser-frozen') === null);
		await until(() => byId('ask-browser-note') !== null);

		expect(added).toHaveLength(0);
		expect(byId('ask-browser-note')!.textContent).toMatch(/changed/);
		await until(() => count('markupRelease') > before);
	});

	it('a capture that names no web address (the page cannot be trusted with one) freezes nothing', async () => {
		answers.markupCapture = { ...FROZEN(), url: 'chrome-error://chromewebdata/' };
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-area') !== null);
		byId('ask-menu-area')!.click();
		await new Promise((r) => setTimeout(r, 600));

		expect(byId('ask-browser-frozen')).toBeNull();
		expect(added).toHaveLength(0);
	});

	it('an area card names the address and title the capture gave (the tab\'s), with the words the page gave', async () => {
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-area') !== null);
		byId('ask-menu-area')!.click();
		await until(() => byId('ask-layer') !== null && byId('ask-picture-img') !== null);
		await new Promise((r) => setTimeout(r, 300));

		const layer = byId('ask-layer')!;
		const r = layer.getBoundingClientRect();
		const at = (fx: number, fy: number) => ({ clientX: r.left + r.width * fx, clientY: r.top + r.height * fy, pointerId: 7, bubbles: true, button: 0, buttons: 1, isPrimary: true, pointerType: 'mouse' });

		layer.dispatchEvent(new PointerEvent('pointerdown', at(0.1, 0.1)));
		layer.dispatchEvent(new PointerEvent('pointermove', at(0.5, 0.5)));
		layer.dispatchEvent(new PointerEvent('pointerup', at(0.6, 0.6)));
		await until(() => added.length === 1);

		expect(added[0]).toMatchObject({ kind: 'area', quote: 'Total 1,240.00', source: { from: 'web', title: 'Quarterly report', where: 'https://example.test/report' } });
		expect(calls.find((c) => c.action === 'marksContext')?.args.marks).toHaveLength(1);
	});
});


describe('marks on a frozen page never come back onto another page', () => {
	/** the toasts the pill raised: their words and, when there is one, the action */
	function toasts() {
		return vi.spyOn(toast, 'info');
	}

	async function freezeAndDraw() {
		await open();
		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-area') !== null);
		byId('ask-menu-area')!.click();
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
		answers.tabs = { ...PAGE, tabs: [{ tab: 2, title: 'Other', url: 'https://example.test/other' }], active: 2 };
		await until(() => byId('ask-browser-frozen') === null, 10_000);

		const dropped = spy.mock.calls.find((c) => /dropped/.test(String(c[0])));

		expect(dropped, 'a line says the marks were dropped').toBeDefined();
		expect((dropped?.[1] as { action?: unknown } | undefined)?.action, 'and offers no Undo').toBeUndefined();

		// a new freeze of the new page starts clean
		const before = count('markupCapture');

		byId('ask-browser')!.click();
		await until(() => byId('ask-menu-area') !== null);
		byId('ask-menu-area')!.click();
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

		answers.tabs = { ...PAGE, tabs: [{ tab: 2, title: 'Other', url: 'https://example.test/other' }], active: 2 };
		await new Promise((r) => setTimeout(r, 1500));

		const before = count('markupCapture');

		action!.onClick();
		await new Promise((r) => setTimeout(r, 400));
		expect(count('markupCapture'), 'the other tab was not frozen').toBe(before);
		expect(byId('ask-browser-frozen')).toBeNull();
		spy.mockRestore();
	});
});
