// Ask about the board (docs/plans/board-ask.md), in a real browser with the real drawing: the button follows the selection, it opens the comment popover at the shapes, the card
// lands in the chat that owns the board (never the one the page shows), and ⇧⌘A reaches the board only while it is open.
import '../../src/app.css';
import BoardAskHarness from './components/BoardAskHarness.svelte';
import { askAboutSelection, currentAskKey } from '#lib/services/ask.service.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import { askFloat } from '#lib/stores/ask-float.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cdp } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const rect = (i: number, text?: string) => ({
	angle: 0,
	backgroundColor: 'transparent',
	boundElements: text ? [{ id: `t${i}`, type: 'text' }] : null,
	fillStyle: 'solid',
	frameId: null,
	groupIds: [],
	height: 40,
	id: `r${i}`,
	index: `a${i}`,
	isDeleted: false,
	link: null,
	locked: false,
	opacity: 100,
	roughness: 1,
	roundness: null,
	seed: 1 + i,
	strokeColor: '#1e1e1e',
	strokeStyle: 'solid',
	strokeWidth: 2,
	type: 'rectangle',
	updated: 1,
	version: 1,
	versionNonce: 1 + i,
	width: 80,
	x: 20 + i * 100,
	y: 20
});
const scene = (n: number) =>
	JSON.stringify({
		appState: {},
		elements: Array.from({ length: n }, (_, i) => rect(i)),
		files: {},
		source: 'margin',
		type: 'excalidraw',
		version: 2
	});
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const label = () => (byId('board-ask') ?? byId('board-feedback'))?.textContent?.trim();

async function until(check: () => boolean, ms = 20_000): Promise<void> {
	const end = Date.now() + ms;

	while (!check()) {
		if (Date.now() > end) throw new Error('timed out');

		await new Promise((r) => setTimeout(r, 50));
	}
}

function standIn(saved: string) {
	const real = globalThis.fetch;

	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const url = input instanceof Request ? input.url : String(input);

		if (!/\/api\/chats\/[^/]+\/board$/.test(url)) return real(input, init);

		return init?.method === 'PUT'
			? Response.json({ ok: true })
			: Response.json({ exists: true, text: saved });
	});
}

/** every shape selected, as a person does it: Cmd+A (both Ctrl and Cmd are held, so it is the select-all of any system) with the drawing focused */
async function selectAll() {
	const session = cdp();

	document.querySelector<HTMLElement>('.excalidraw-container')?.focus();
	await session.send('Input.dispatchKeyEvent', {
		code: 'KeyA',
		key: 'a',
		modifiers: 6,
		type: 'keyDown',
		windowsVirtualKeyCode: 65
	});
	await session.send('Input.dispatchKeyEvent', {
		code: 'KeyA',
		key: 'a',
		modifiers: 6,
		type: 'keyUp',
		windowsVirtualKeyCode: 65
	});
}

/** the real key press (Shift+Cmd+A) with the drawing focused, as the browser reports it: `key` is 'A' with Shift held, but a layout or a driver may say 'a' */
async function pressAskKey(key: 'A' | 'a') {
	const session = cdp();

	document.querySelector<HTMLElement>('.excalidraw-container')?.focus();
	// Shift = 8, Meta = 4
	await session.send('Input.dispatchKeyEvent', {
		code: 'KeyA',
		key,
		modifiers: 12,
		type: 'rawKeyDown',
		windowsVirtualKeyCode: 65
	});
	await session.send('Input.dispatchKeyEvent', {
		code: 'KeyA',
		key,
		modifiers: 12,
		type: 'keyUp',
		windowsVirtualKeyCode: 65
	});
}

async function open(shapes = 3) {
	const owner = `board-${crypto.randomUUID()}`;

	standIn(scene(shapes));
	render(BoardAskHarness, { chat: owner });
	await until(
		() =>
			byId('board')?.getAttribute('data-phase') === 'ready' &&
			document.querySelector('.excalidraw') !== null
	);

	return owner;
}

beforeEach(() => {
	askStore.reset();
	// no chat is open in this page: a card with no chat of its own would go to the New chat box, which would navigate
	vi.spyOn(conversationsStore, 'openNewChat').mockResolvedValue(undefined);
});
afterEach(() => {
	vi.restoreAllMocks();
	askFloat.close();
	askStore.reset();
	document.body.replaceChildren();
});

describe('the board button follows the selection', () => {
	it('says Get feedback with nothing selected, and counts the selected shapes', async () => {
		await open(3);

		expect(label()).toBe('Get feedback');

		await selectAll();
		await until(() => byId('board-ask')?.getAttribute('data-count') === '3');

		expect(label()).toBe('Ask about 3 shapes');
	});
});

describe('asking about the selected shapes', () => {
	it('opens the comment popover at the shapes, and Enter adds ONE card to the chat that owns the board, not to the one the page shows', async () => {
		const owner = await open(3);

		await selectAll();
		await until(() => byId('board-ask') !== null);
		byId('board-ask')?.click();
		await until(() => byId('ask-float') !== null && byId('ask-float')!.style.left !== '');

		const frame = byId('board-canvas')!.getBoundingClientRect();
		const popover = byId('ask-float')!.getBoundingClientRect();

		expect(byId('ask-float-kind')?.textContent).toContain('Shapes');
		expect(popover.left).toBeGreaterThanOrEqual(frame.left - 1);
		expect(popover.right).toBeLessThanOrEqual(frame.right + 1);

		const field = byId('ask-float-input') as HTMLInputElement;

		field.value = 'is this clear?';
		field.dispatchEvent(new Event('input', { bubbles: true }));
		byId('ask-float-add')?.click();
		await until(() => askStore.items(owner).length === 1);

		const [card] = askStore.items(owner);

		expect(card.kind).toBe('shapes');
		expect(card.comment).toBe('is this clear?');
		expect(card.quote).toMatch(/^3 shapes/);
		expect(card.source.from).toBe('board');
		// the page shows no chat of that id: nothing may have gone to the box it does show
		expect(askStore.items(currentAskKey())).toHaveLength(0);
	});

	it('Esc closes the popover and adds nothing', async () => {
		const owner = await open(2);

		await selectAll();
		await until(() => byId('board-ask') !== null);
		byId('board-ask')?.click();
		await until(() => byId('ask-float') !== null);
		window.dispatchEvent(
			new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
		);
		await until(() => byId('ask-float') === null);

		expect(askStore.items(owner)).toHaveLength(0);
	});

	it('⇧⌘A opens the same popover while the board has a selection, and does nothing without one', async () => {
		await open(2);

		expect(askAboutSelection()).toBe(false);
		expect(byId('ask-float')).toBeNull();

		await selectAll();
		await until(() => byId('board-ask') !== null);

		expect(askAboutSelection()).toBeUndefined();
		await until(() => byId('ask-float') !== null);
	});

	for (const key of ['A', 'a'] as const)
		it(`a real Shift+Cmd+${key} key press with the drawing focused opens the popover and keeps the selection (no select-all)`, async () => {
			const owner = await open(3);
			// one shape selected by a click, so that "select all" would be visible as a change
			const canvas = document.querySelector<HTMLCanvasElement>(
				'[data-testid=board-canvas] canvas.interactive'
			)!;
			const box = canvas.getBoundingClientRect();
			const frame = window.frameElement?.getBoundingClientRect();
			const scale = frame ? frame.width / window.innerWidth : 1;
			const x = (frame?.left ?? 0) + (box.left + 20) * scale;
			const y = (frame?.top ?? 0) + (box.top + 40) * scale;
			const session = cdp();

			// the scene's boxes sit at y 20..60 in scene coordinates, which the canvas shows at its own top-left plus the offset of the first render; a click on the first box's edge (a transparent box is hit on its outline)
			await session.send('Input.dispatchMouseEvent', { button: 'none', type: 'mouseMoved', x, y });
			await session.send('Input.dispatchMouseEvent', {
				button: 'left',
				buttons: 1,
				clickCount: 1,
				type: 'mousePressed',
				x,
				y
			});
			await session.send('Input.dispatchMouseEvent', {
				button: 'left',
				buttons: 0,
				clickCount: 1,
				type: 'mouseReleased',
				x,
				y
			});
			await until(() => byId('board-ask')?.getAttribute('data-count') === '1');

			await pressAskKey(key);
			await until(() => byId('ask-float') !== null);

			expect(byId('board-ask')?.getAttribute('data-count')).toBe('1');
			expect(askStore.items(owner)).toHaveLength(0);
		});

	it('selected words win over selected shapes: the popover is for the words, and they are not dropped', async () => {
		await open(2);
		await selectAll();
		await until(() => byId('board-ask') !== null);

		const node = byId('words')!.firstChild as Text;

		window.getSelection()?.setBaseAndExtent(node, 5, node, 15);

		expect(askAboutSelection()).toBeUndefined();
		await until(() => byId('ask-float') !== null);
		expect(byId('ask-float-kind')?.textContent).not.toContain('Shapes');
		expect(byId('ask-float-preview')?.textContent).toContain('words in t');
		window.getSelection()?.removeAllRanges();
	});

	it('draws the dashed outline only inside the board when the shapes are panned partly out of it', async () => {
		await open(3);

		const canvas = document.querySelector<HTMLCanvasElement>(
			'[data-testid=board-canvas] canvas.interactive'
		)!;
		const box = canvas.getBoundingClientRect();
		const frame = window.frameElement?.getBoundingClientRect();
		const scale = frame ? frame.width / window.innerWidth : 1;
		const session = cdp();

		// pan the drawing so the first boxes leave the board on the left (a plain wheel pans)
		await session.send('Input.dispatchMouseEvent', {
			deltaX: 90,
			deltaY: 0,
			type: 'mouseWheel',
			x: (frame?.left ?? 0) + (box.left + box.width / 2) * scale,
			y: (frame?.top ?? 0) + (box.top + box.height / 2) * scale
		});
		await new Promise((r) => setTimeout(r, 300));
		await selectAll();
		await until(() => byId('board-ask') !== null);
		byId('board-ask')?.click();
		await until(() => byId('ask-pending-mark') !== null);

		const board = byId('board-canvas')!.getBoundingClientRect();
		const marks = [...document.querySelectorAll('[data-testid=ask-pending-mark]')].map((e) =>
			e.getBoundingClientRect()
		);

		expect(marks.length).toBeGreaterThan(0);

		for (const m of marks) {
			expect(m.left).toBeGreaterThanOrEqual(board.left - 0.5);
			expect(m.right).toBeLessThanOrEqual(board.right + 0.5);
		}
	});

	it('is let go when the board closes: ⇧⌘A reaches no dead board, and a popover that was open closes', async () => {
		const owner = `board-${crypto.randomUUID()}`;

		standIn(scene(2));

		const view = render(BoardAskHarness, { chat: owner });

		await until(
			() =>
				byId('board')?.getAttribute('data-phase') === 'ready' &&
				document.querySelector('.excalidraw') !== null
		);
		await selectAll();
		await until(() => byId('board-ask') !== null);
		byId('board-ask')?.click();
		await until(() => byId('ask-float') !== null);
		await view.unmount();

		expect(askAboutSelection()).toBe(false);
		await until(() => byId('ask-float') === null);
		expect(askStore.items(owner)).toHaveLength(0);
	});
});
