// Floating ask (S9a, real browser): the white pill at the end of the selected words, the small dark popover under them, Enter adds ONE card with the comment,
// Esc closes without adding, and the numbered bubble reopens the card's own comment (one source of truth with the chat list).
import '../../src/app.css';
import AskFloatHarness from './components/AskFloatHarness.svelte';
import { currentAskKey } from '#lib/services/ask.service.ts';
import { askFloat } from '#lib/stores/ask-float.svelte.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

const TEXT = '# Budget\n\nFirst paragraph here.\nSecond paragraph here.\n';

beforeEach(() => {
	askStore.reset();
	// no chat is open in this page: the card goes to New chat, which would navigate
	vi.spyOn(conversationsStore, 'openNewChat').mockResolvedValue(undefined);
});
afterEach(() => {
	vi.restoreAllMocks();
	askFloat.close();
	askStore.reset();
	window.getSelection()?.removeAllRanges();
});

async function settled() {
	await tick();
	await new Promise((r) => setTimeout(r, 120));
	await tick();
}

const q = <T extends HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
const part = () => document.querySelector<HTMLElement>('[data-ask-part]') as HTMLElement;
const cards = () => askStore.items(currentAskKey());

async function select(from = 10, to = 30) {
	const node = part().firstChild as Text;

	window.getSelection()?.setBaseAndExtent(node, from, node, to);
	await settled();
}

const key = (k: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...init }));

describe('the pill', () => {
	it('shows beside the end of a settled selection and hides when it goes', async () => {
		render(AskFloatHarness);
		expect(q('selection-bar')).toBeNull();

		await select();
		const pill = q('selection-bar');

		expect(pill).not.toBeNull();
		expect(pill?.textContent).toContain('Ask about this');

		window.getSelection()?.removeAllRanges();
		await settled();

		expect(q('selection-bar')).toBeNull();
	});

	it('sits within 24 px of where the selection ends, and out of the Tab order', async () => {
		render(AskFloatHarness);
		await select();
		const range = (window.getSelection() as Selection).getRangeAt(0).getClientRects();
		const last = range[range.length - 1];
		const pill = (q('selection-bar') as HTMLElement).getBoundingClientRect();

		expect(Math.abs(pill.left - (last.right - 24))).toBeLessThanOrEqual(24);
		expect(pill.top).toBeGreaterThanOrEqual(last.bottom);
		expect(pill.top - last.bottom).toBeLessThanOrEqual(24);
		expect(q('selection-ask')?.getAttribute('tabindex')).toBe('-1');
	});
});

describe('the popover', () => {
	it('opens from the pill with the field focused, the words and the place shown, and the pill gone', async () => {
		render(AskFloatHarness);
		await select(10, 30);
		q('selection-ask')?.click();
		await settled();

		const input = q<HTMLInputElement>('ask-float-input');

		expect(q('ask-float')).not.toBeNull();
		expect(document.activeElement).toBe(input);
		expect(input?.getAttribute('aria-label')).toBe('Tell the model what to change');
		expect(q('ask-float-preview')?.textContent).toBe(TEXT.slice(10, 30).replace(/\s+/g, ' ').trim());
		expect(q('ask-float-kind')?.textContent).toMatch(/lines? 3/);
		expect(q('selection-bar')).toBeNull();
		expect(cards()).toHaveLength(0);
		expect(document.querySelectorAll('[data-testid="ask-pending-mark"]').length).toBeGreaterThan(0);
	});

	it('sits directly under the selection, inside the panel', async () => {
		render(AskFloatHarness);
		await select(10, 30);
		const last = [...(window.getSelection() as Selection).getRangeAt(0).getClientRects()].at(-1) as DOMRect;

		q('selection-ask')?.click();
		await settled();
		const box = (q('ask-float') as HTMLElement).getBoundingClientRect();
		const panel = (q('side-panel') as HTMLElement).getBoundingClientRect();

		expect(box.top).toBeGreaterThanOrEqual(last.bottom);
		expect(box.top - last.bottom).toBeLessThanOrEqual(16);
		expect(box.left).toBeGreaterThanOrEqual(panel.left);
		expect(box.right).toBeLessThanOrEqual(panel.right);
	});

	it('Enter adds ONE card with the typed comment, and the popover closes', async () => {
		render(AskFloatHarness);
		await select(10, 30);
		q('selection-ask')?.click();
		await settled();

		const input = q<HTMLInputElement>('ask-float-input') as HTMLInputElement;

		input.value = 'make it shorter';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		(q('ask-float') as HTMLElement).querySelector('form')?.requestSubmit();
		await settled();

		expect(cards()).toHaveLength(1);
		expect(cards()[0].comment).toBe('make it shorter');
		expect(cards()[0].quote).toBe(TEXT.slice(10, 30).trim());
		expect(q('ask-float')).toBeNull();
	});

	it('an empty Enter adds the card without a comment', async () => {
		render(AskFloatHarness);
		await select();
		q('selection-ask')?.click();
		await settled();
		(q('ask-float') as HTMLElement).querySelector('form')?.requestSubmit();
		await settled();

		expect(cards()).toHaveLength(1);
		expect(cards()[0].comment).toBe('');
	});

	it('Esc with words typed clears them; Esc again closes without adding and puts the selection back; a third clears it', async () => {
		render(AskFloatHarness);
		await select();
		q('selection-ask')?.click();
		await settled();

		const input = q<HTMLInputElement>('ask-float-input') as HTMLInputElement;

		input.value = 'x';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		await settled();
		key('Escape');
		await settled();

		expect(q<HTMLInputElement>('ask-float-input')?.value).toBe('');

		key('Escape');
		await settled();

		expect(q('ask-float')).toBeNull();
		expect(cards()).toHaveLength(0);
		expect(window.getSelection()?.toString()).not.toBe('');
		expect(q('selection-bar')).not.toBeNull();

		key('Escape');
		await settled();

		expect(window.getSelection()?.toString()).toBe('');
		expect(q('selection-bar')).toBeNull();
	});
});

describe('the numbered bubble', () => {
	it('reopens that card\'s own comment; typing saves it to the card, and a change made in the chat shows in the popover', async () => {
		render(AskFloatHarness);
		await select(10, 30);
		q('selection-ask')?.click();
		await settled();
		(q('ask-float') as HTMLElement).querySelector('form')?.requestSubmit();
		await settled();

		q('ask-bubble')?.click();
		await settled();

		const input = q<HTMLInputElement>('ask-float-input') as HTMLInputElement;

		expect(q('ask-float')).not.toBeNull();
		expect(document.activeElement).toBe(input);

		input.value = 'tighten';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		await settled();

		expect(cards()[0].comment).toBe('tighten');

		askStore.setComment(currentAskKey(), cards()[0].id, 'from the chat');
		await settled();

		expect(q<HTMLInputElement>('ask-float-input')?.value).toBe('from the chat');
		expect(cards()).toHaveLength(1);
	});

	it('the card detail opening in the chat closes the popover: one editor at a time', async () => {
		render(AskFloatHarness);
		await select();
		q('selection-ask')?.click();
		await settled();
		(q('ask-float') as HTMLElement).querySelector('form')?.requestSubmit();
		await settled();
		q('ask-bubble')?.click();
		await settled();

		askStore.opened = cards()[0].id;
		await settled();

		expect(q('ask-float')).toBeNull();
	});
});

describe('review fixes', () => {
	async function open(from = 10, to = 30) {
		await select(from, to);
		q('selection-ask')?.click();
		await settled();
	}
	const type = async (v: string) => {
		const input = q<HTMLInputElement>('ask-float-input') as HTMLInputElement;

		input.value = v;
		input.dispatchEvent(new Event('input', { bubbles: true }));
		await settled();
	};

	it('a typed comment does not carry to the next target', async () => {
		render(AskFloatHarness);
		await open();
		await type('first words');
		key('Escape');
		key('Escape');
		await settled();
		await open(35, 50);

		expect(q<HTMLInputElement>('ask-float-input')?.value).toBe('');
	});

	it('a second Enter or check click cannot add the same card twice', async () => {
		render(AskFloatHarness);
		await open();
		const form = (q('ask-float') as HTMLElement).querySelector('form') as HTMLFormElement;

		form.requestSubmit();
		form.requestSubmit();
		await settled();

		expect(cards()).toHaveLength(1);
	});

	it('closes when the card it edits is removed', async () => {
		render(AskFloatHarness);
		await open();
		(q('ask-float') as HTMLElement).querySelector('form')?.requestSubmit();
		await settled();
		q('ask-bubble')?.click();
		await settled();
		expect(q('ask-float')).not.toBeNull();

		askStore.remove(currentAskKey(), cards()[0].id);
		await settled();

		expect(q('ask-float')).toBeNull();
	});

	it('a press outside an unconfirmed popover drops it, adds nothing, and the new selection gets its pill', async () => {
		render(AskFloatHarness);
		await open();
		document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
		await settled();

		expect(q('ask-float')).toBeNull();
		expect(cards()).toHaveLength(0);

		await select(35, 50);

		expect(q('selection-bar')).not.toBeNull();
	});

	it('a stale place does not close a NEW popover: the file changes twice, then a new selection stays open', async () => {
		const { sidePanel } = await import('#lib/stores/side-panel.svelte.ts');

		render(AskFloatHarness);
		await open();
		sidePanel.show('files', 'a.md');
		await settled();

		expect(q('ask-float')).toBeNull();

		sidePanel.show('files', 'b.md');
		await settled();
		await open(35, 50);

		expect(q('ask-float')).not.toBeNull();
		sidePanel.show('files');
	});
});

describe('a drawing is cleared only when its card is added', () => {
	async function drawn() {
		const { AskInk } = await import('#lib/utils/ask/ink.svelte.ts');
		const { askAboutMarks } = await import('#lib/services/ask-picture.service.ts');
		const canvas = document.createElement('canvas');

		canvas.width = 40;
		canvas.height = 40;
		(canvas.getContext('2d') as CanvasRenderingContext2D).fillRect(0, 0, 40, 40);

		const img = new Image();

		img.src = canvas.toDataURL('image/png');
		await img.decode();
		// the picture sits on screen under the popover
		img.style.cssText = 'position:fixed;left:20px;top:20px;width:120px;height:120px';
		document.body.append(img);

		const ink = new AskInk();

		ink.add({ a: { x: 0.1, y: 0.1 }, b: { x: 0.6, y: 0.6 }, id: 'm1', kind: 'box', note: '', page: 1 });

		// what a view does: the marks go in onadded, and only there
		const ask = { img, onadded: () => ink.reset(), surface: { from: 'image' as const, title: 'p.png', where: 'p.png', version: 'v1' } };

		return { ask, ink, marks: () => askAboutMarks(ask, ink.marks) };
	}

	it('Add then Esc keeps the ink; Add then Enter clears it', async () => {
		render(AskFloatHarness);
		const one = await drawn();

		await one.marks();
		await settled();

		expect(q('ask-float')).not.toBeNull();
		expect(one.ink.has).toBe(true);

		key('Escape');
		await settled();

		expect(q('ask-float')).toBeNull();
		expect(one.ink.has).toBe(true);
		expect(cards()).toHaveLength(0);

		await one.marks();
		await settled();
		(q('ask-float') as HTMLElement).querySelector('form')?.requestSubmit();
		await settled();

		expect(cards()).toHaveLength(1);
		expect(one.ink.has).toBe(false);
	});

	it('a refused add (over the list cap) keeps the ink', async () => {
		render(AskFloatHarness);

		for (let i = 0; i < 20; i++) askStore.add(currentAskKey(), { at: {}, comment: '', id: `c${i}`, kind: 'area', source: { from: 'file', label: 'f', title: 't', where: 'w' } });

		const one = await drawn();

		await one.marks();
		await settled();
		(q('ask-float') as HTMLElement).querySelector('form')?.requestSubmit();
		await settled();

		expect(cards()).toHaveLength(20);
		expect(one.ink.has).toBe(true);
	});
});
