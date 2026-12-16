// board_hide: closes THIS chat's Board tab, waits for the board's own save, and says plainly when it cannot.
import { executeBoardTool } from '#lib/services/board-tools.service.ts';
import { liveBoard, setLiveBoard } from '#lib/utils/board/board-live.ts';
import { runExclusive } from '#lib/utils/board/board-queue.ts';
import { rememberRetry, settle } from '#lib/utils/board/board-saves.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface PanelState {
	boardChat: string | null;
	closed: number;
	onClose: () => void;
	onOpen: () => void;
	open: boolean;
	opened: number;
}

const panel = vi.hoisted((): PanelState => ({
	boardChat: 'c1',
	closed: 0,
	onClose: () => undefined,
	onOpen: () => undefined,
	open: true,
	opened: 0
}));
const device = vi.hoisted(() => ({ isMobile: false }));

vi.mock('#lib/stores/side-panel.svelte.ts', () => ({
	sidePanel: {
		get boardChat() {
			return panel.boardChat;
		},
		closeBoard: () => {
			if (!panel.open) return false;

			panel.open = false;
			panel.closed++;
			panel.onClose();

			return true;
		},
		openBoard: () => {
			panel.open = true;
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

const hide = (chat: string | null = 'c1', signal?: AbortSignal, run?: object) =>
	executeBoardTool('board_hide', '{}', chat, { run, signal });
const show = (run: object) => executeBoardTool('board_show', '{}', 'c1', { run });
const live = { elementsText: () => '[]', replaceElements: () => undefined };

beforeEach(() => {
	panel.boardChat = 'c1';
	panel.closed = 0;
	panel.opened = 0;
	panel.open = true;
	panel.onClose = () => undefined;
	panel.onOpen = () => undefined;
	device.isMobile = false;
	setLiveBoard('c1', null);
	setLiveBoard('c2', null);
	settle('c1');
});

describe('board_hide', () => {
	it('closes the tab and answers only after the board finished saving (its closing holds the chat line)', async () => {
		let saved = false;

		setLiveBoard('c1', live);
		panel.onClose = () => {
			void runExclusive('c1', async () => {
				await new Promise((r) => setTimeout(r, 40));
				saved = true;
				setLiveBoard('c1', null);
			});
		};

		const out = await hide();

		expect(out).toEqual({ content: 'Board closed. The drawing is saved.', isError: false });
		expect(saved).toBe(true);
		expect(panel.closed).toBe(1);
		expect(liveBoard('c1')).toBeUndefined();
	});

	it('says the board is not open when there is no Board tab (nothing is done)', async () => {
		panel.open = false;

		const out = await hide();

		expect(out).toEqual({ content: 'The board is not open.', isError: false });
		expect(panel.closed).toBe(0);
	});

	it('is a plain error for no chat, for a chat that is not on screen (nothing is closed) and for a window with no side panel', async () => {
		expect((await hide(null)).isError).toBe(true);

		panel.boardChat = 'other';
		expect((await hide('c1')).isError).toBe(true);
		expect(panel.closed).toBe(0); // another chat's board was not closed for it

		panel.boardChat = 'c1';
		device.isMobile = true;
		expect((await hide()).content).toContain('no side panel');
		expect(panel.closed).toBe(0);
	});

	it('reports a board that is still registered after its line was free', async () => {
		setLiveBoard('c1', live);

		const out = await hide(); // closing queued nothing: the board stays registered

		expect(out.isError).toBe(true);
		expect(out.content).toContain('did not finish closing');
	});

	it('a call stopped while it waits for the save gives up, and the save carries on', async () => {
		let saved = false;
		const stop = new AbortController();

		setLiveBoard('c1', live);
		panel.onClose = () => {
			void runExclusive('c1', async () => {
				await new Promise((r) => setTimeout(r, 40));
				saved = true;
				setLiveBoard('c1', null);
			});
		};

		const call = hide('c1', stop.signal);

		await new Promise((r) => setTimeout(r, 5));
		stop.abort();

		const out = await call;

		expect(out.isError).toBe(true);
		expect(out.content).toContain('Stopped');
		await runExclusive('c1', async () => undefined);
		expect(saved).toBe(true);
	});

	it('lets a later board_show of the same run open the board again (a hide resets the once-per-run record)', async () => {
		const run = {};

		panel.onOpen = () => setLiveBoard('c1', live);
		panel.onClose = () => setLiveBoard('c1', null);

		expect((await show(run)).content).toBe('Board opened.');
		expect((await show(run)).content).toContain('did not switch your view'); // the limit still holds without a hide
		expect(panel.opened).toBe(1);

		expect((await hide('c1', undefined, run)).content).toBe('Board closed. The drawing is saved.');
		expect((await show(run)).content).toBe('Board opened.');
		expect(panel.opened).toBe(2);
	});

	it('a hide with nothing open does not touch the once-per-run record', async () => {
		const run = {};

		panel.onOpen = () => setLiveBoard('c1', live);

		await show(run);
		panel.open = false;
		await hide('c1', undefined, run);
		expect((await show(run)).content).toContain('did not switch your view');
	});

	it('never says the drawing is saved when the close could not save it (a Try again was offered)', async () => {
		setLiveBoard('c1', live);
		panel.onClose = () => {
			void runExclusive('c1', async () => {
				rememberRetry('c1', 'toast-1'); // what Board.svelte does when the write failed
				setLiveBoard('c1', null);
			});
		};

		const out = await hide();

		expect(out.isError).toBe(true);
		expect(out.content).not.toContain('The drawing is saved');
		expect(out.content).toContain('could not be saved');
	});

	it('a stopped wait does not claim the drawing is saved', async () => {
		const stop = new AbortController();

		setLiveBoard('c1', live);
		panel.onClose = () => {
			void runExclusive('c1', async () => {
				await new Promise((r) => setTimeout(r, 40));
				setLiveBoard('c1', null);
			});
		};

		const call = hide('c1', stop.signal);

		await new Promise((r) => setTimeout(r, 5));
		stop.abort();
		expect((await call).content).toContain('still saving');
		await runExclusive('c1', async () => undefined); // let the slow close finish before the next test
	});

	it('refuses while the person is typing on the board, and leaves the tab open', async () => {
		setLiveBoard('c1', { ...live, isEditing: () => true });

		const out = await hide();

		expect(out).toEqual({ content: 'The person is typing on the board; I left it open.', isError: true });
		expect(panel.closed).toBe(0);
	});

	it('a stopped hide does not reset the once-per-run record', async () => {
		const run = {};
		const stop = new AbortController();

		panel.onOpen = () => setLiveBoard('c1', live);
		await show(run);
		panel.onClose = () => {
			void runExclusive('c1', async () => {
				await new Promise((r) => setTimeout(r, 40));
				setLiveBoard('c1', null);
			});
		};

		const call = hide('c1', stop.signal, run);

		await new Promise((r) => setTimeout(r, 5));
		stop.abort();
		await call;
		await runExclusive('c1', async () => undefined);
		expect((await show(run)).content).toContain('did not switch your view');
	});

	it('resets the once-per-run record at most once per run: show, hide, show, hide, show ends on "did not switch"', async () => {
		const run = {};

		panel.onOpen = () => setLiveBoard('c1', live);
		panel.onClose = () => setLiveBoard('c1', null);

		expect((await show(run)).content).toBe('Board opened.');
		expect((await hide('c1', undefined, run)).isError).toBe(false);
		expect((await show(run)).content).toBe('Board opened.'); // the one reset
		expect((await hide('c1', undefined, run)).isError).toBe(false);
		expect((await show(run)).content).toContain('did not switch your view');
		expect(panel.opened).toBe(2);
	});
});
