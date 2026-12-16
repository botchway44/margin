// The Board tab in a real browser, the store's board route answered by a stand-in (the throwaway store gives its page token only to the app's own origin; the real store and the real app are
// store/tests/test_board_routes.py and desktop/test/whiteboard.mjs): the drawing library is loaded only when the tab opens,
// a saved board comes back, the new-chat page offers none, and opening it makes no request to anything but the app itself.
import '../../src/app.css';
import Board from '#lib/components/app/board/Board.svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
