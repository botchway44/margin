// The Board tab in a real browser, the store's board route answered by a stand-in (the throwaway store gives its page token only to the app's own origin; the real store and the real app are
// store/tests/test_board_routes.py and desktop/test/whiteboard.mjs): the drawing library is loaded only when the tab opens,
// a saved board comes back, the new-chat page offers none, and opening it makes no request to anything but the app itself.
import '../../src/app.css';
import Board from '#lib/components/app/board/Board.svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cdp } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

const scene = (n: number) =>
	JSON.stringify({
		appState: {},
		elements: Array.from({ length: n }, (_, i) => ({
			angle: 0,
			backgroundColor: 'transparent',
			boundElements: null,
			customData: undefined,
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
		})),
		files: {},
		source: 'margin',
		type: 'excalidraw',
		version: 2
	});
const chatId = () => `board-${crypto.randomUUID()}`;
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

async function until(check: () => boolean, ms = 20_000): Promise<void> {
	const end = Date.now() + ms;

	while (!check()) {
		if (Date.now() > end) throw new Error('timed out');

		await new Promise((r) => setTimeout(r, 50));
	}
}

/** answers GET .../board with `saved` (null: none) and records the PUTs; every other request goes on as it was */
function standIn(saved: string | null) {
	const real = globalThis.fetch;
	const puts: string[] = [];

	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const url = input instanceof Request ? input.url : String(input);

		if (!/\/api\/chats\/[^/]+\/board$/.test(url)) return real(input, init);

		if (init?.method === 'PUT') {
			puts.push(String(init.body));

			return Response.json({ ok: true });
		}

		return Response.json(saved === null ? { exists: false } : { exists: true, text: saved });
	});

	return puts;
}

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

describe('the Board tab', () => {
	it('opens an empty board for a chat with none: ready, no drawn things, nothing saved', async () => {
		const puts = standIn(null);

		render(Board, { chat: chatId() });
		await until(
			() =>
				byId('board')?.getAttribute('data-phase') === 'ready' &&
				document.querySelector('.excalidraw') !== null
		);
		await new Promise((r) => setTimeout(r, 1500)); // longer than the autosave's quiet time

		expect(byId('board')!.getAttribute('data-shapes')).toBe('0');
		expect(puts).toEqual([]);
	});

	it('brings a saved board back (the drawn things are counted)', async () => {
		standIn(scene(3));
		render(Board, { chat: chatId() });
		await until(() => byId('board')?.getAttribute('data-phase') === 'ready');

		expect(byId('board')!.getAttribute('data-shapes')).toBe('3');
	});

	it('makes no request to anything but the app itself while it opens', async () => {
		standIn(scene(1));
		performance.clearResourceTimings();
		render(Board, { chat: chatId() });
		await until(
			() =>
				byId('board')?.getAttribute('data-phase') === 'ready' &&
				document.querySelector('.excalidraw') !== null
		);
		await new Promise((r) => setTimeout(r, 1000));

		const outside = performance
			.getEntriesByType('resource')
			.map((e) => e.name)
			.filter((url) => new URL(url, location.href).origin !== location.origin);

		expect(outside).toEqual([]);
	});
});


/** a rectangle drawn with real input events (the browser's own devtools input), as a person draws one: the `r` key, then a drag */
async function drawRectangle(n: number) {
	const session = cdp();
	const canvas = document.querySelector<HTMLCanvasElement>('[data-testid=board-canvas] canvas.interactive');

	if (!canvas) throw new Error('no drawing canvas');

	const box = canvas.getBoundingClientRect();
	// the tests run in a frame of the runner's page: the devtools input is in the outer page's coordinates
	const frame = window.frameElement?.getBoundingClientRect();
	const scale = frame ? frame.width / window.innerWidth : 1;
	const x = (frame?.left ?? 0) + (box.left + box.width * 0.2 + n * 60) * scale;
	const y = (frame?.top ?? 0) + (box.top + box.height * 0.5) * scale;
	const wait = () => new Promise((r) => setTimeout(r, 80));

	document.querySelector<HTMLElement>('.excalidraw-container')?.focus();
	await session.send('Input.dispatchKeyEvent', { code: 'KeyR', key: 'r', text: 'r', type: 'keyDown', windowsVirtualKeyCode: 82 });
	await session.send('Input.dispatchKeyEvent', { code: 'KeyR', key: 'r', type: 'keyUp', windowsVirtualKeyCode: 82 });
	await wait();
	await session.send('Input.dispatchMouseEvent', { button: 'none', type: 'mouseMoved', x, y });
	await session.send('Input.dispatchMouseEvent', { button: 'left', buttons: 1, clickCount: 1, type: 'mousePressed', x, y });

	for (const d of [10, 20, 30, 40]) {
		await session.send('Input.dispatchMouseEvent', { button: 'left', buttons: 1, type: 'mouseMoved', x: x + d, y: y + d });
		await wait();
	}

	await session.send('Input.dispatchMouseEvent', { button: 'left', buttons: 0, clickCount: 1, type: 'mouseReleased', x: x + 40, y: y + 40 });
}

describe('a save that is still on its way when the chat changes', () => {
	it('is written to the chat it came from, never to the chat now shown', async () => {
		const real = globalThis.fetch;
		const puts: { url: string }[] = [];

		let release: () => void = () => undefined;

		const gate = new Promise<void>((r) => {
			release = r;
		});

		vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
			const url = input instanceof Request ? input.url : String(input);

			if (/\/api\/ui-token$/.test(url)) return Response.json({ token: 'test-token' });

			if (!/\/api\/chats\/[^/]+\/board/.test(url)) return real(input, init);

			if (init?.method === 'PUT') {
				puts.push({ url });
				await gate; // held on its way

				return Response.json({ ok: true });
			}

			return Response.json({ exists: false });
		});

		const screen = render(Board, { chat: 'chat-a' });

		screen.container.style.height = '600px'; // the board fills its parent, as it fills the panel

		await until(() => byId('board')?.getAttribute('data-phase') === 'ready' && document.querySelector('canvas.interactive') !== null);
		await new Promise((r) => setTimeout(r, 500));
		await drawRectangle(0);
		await until(() => byId('board')!.getAttribute('data-shapes') === '1');
		await until(() => puts.length === 1, 5000); // the first save is on its way
		await drawRectangle(1); // a second change waits behind it
		await until(() => byId('board')!.getAttribute('data-shapes') === '2');
		await screen.rerender({ chat: 'chat-b' }); // the page moves to another chat while the first save is still held
		screen.unmount();
		release();
		await until(() => puts.length >= 2, 5000);

		expect(puts.map((p) => decodeURIComponent(p.url.split('/api/chats/')[1].split('/')[0]))).toEqual(['chat-a', 'chat-a']);
	});
});
