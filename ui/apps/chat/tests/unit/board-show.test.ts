// board_show: opens THIS chat's Board tab, waits for the board to be registered, and says plainly when it cannot.
import { executeBoardTool } from '#lib/services/board-tools.service.ts';
import { liveBoard, setLiveBoard } from '#lib/utils/board/board-live.ts';
import { runExclusive } from '#lib/utils/board/board-queue.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const panel = vi.hoisted(() => ({
	boardChat: 'c1' as string | null,
	onOpen: () => undefined as void,
	opened: 0
}));
const device = vi.hoisted(() => ({ isMobile: false }));

vi.mock('#lib/stores/side-panel.svelte.ts', () => ({
	sidePanel: {
		get boardChat() {
			return panel.boardChat;
		},
		openBoard: () => {
			panel.opened++;
			panel.onOpen();
		}
	}
}));
vi.mock('#lib/stores/device.svelte.ts', () => ({ deviceStore: device }));
vi.mock('#lib/services/board.service.ts', () => ({
	readBoard: async () => ({ setAside: false, text: null }),
	writeBoard: async () => undefined
}));

const show = (chat: string | null = 'c1', signal?: AbortSignal) =>
	executeBoardTool('board_show', '{}', chat, { signal });
const live = { elementsText: () => '[]', replaceElements: () => undefined };

beforeEach(() => {
	panel.boardChat = 'c1';
	panel.opened = 0;
	panel.onOpen = () => undefined;
	device.isMobile = false;
	setLiveBoard('c1', null);
	setLiveBoard('c2', null);
});

describe('board_show', () => {
	it('opens the tab and answers once the board has registered (its opening holds the chat line until then)', async () => {
		panel.onOpen = () => {
			void runExclusive('c1', async () => {
				await new Promise((r) => setTimeout(r, 30));
				setLiveBoard('c1', live);
			});
		};

		const out = await show();

		expect(out).toEqual({ content: 'Board opened.', isError: false });
		expect(panel.opened).toBe(1);
		expect(liveBoard('c1')).toBeDefined();
	});

	it('says the board is already open, and still selects its tab', async () => {
		setLiveBoard('c1', live);

		const out = await show();

		expect(out.content).toBe('The board is already open.');
		expect(panel.opened).toBe(1);
	});

	it('is a plain error for no chat, for a chat that is not on screen (nothing is opened) and for a window with no side panel', async () => {
		expect((await show(null)).isError).toBe(true);

		panel.boardChat = 'other';
		expect((await show('c1')).isError).toBe(true);
		expect(panel.opened).toBe(0); // another chat's board was not opened for it

		panel.boardChat = 'c1';
		device.isMobile = true;
		expect((await show()).content).toContain('no side panel');
		expect(panel.opened).toBe(0);
	});

	it('says so when the tab opened but the board never registered', async () => {
		vi.useFakeTimers();

		const call = show();

		await vi.advanceTimersByTimeAsync(3000);

		const out = await call;

		vi.useRealTimers();
		expect(out.isError).toBe(true);
		expect(out.content).toContain('did not finish opening');
	});
});
