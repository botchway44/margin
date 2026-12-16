/**
 * `board_show`: opens (or selects) this chat's Board tab in the side panel, the same action as `/board` and the + menu row. It acts only on the CALLING chat, and only
 * when that chat is the one on screen (the panel belongs to the chat on screen; another chat's board is never opened for it). It waits its turn behind a board that is
 * already opening, and after asking for the tab it waits for the board's own opening to finish (the opening holds the chat's line, utils/board/board-queue.ts), so the
 * model's next call finds the live board registered. When the board does not become ready, the answer says so and the board tools use the saved file.
 */
import { deviceStore } from '#lib/stores/device.svelte.ts';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import { liveBoard, markBoard } from '#lib/utils/board/board-live.ts';
import { isStopped, runExclusive } from '#lib/utils/board/board-queue.ts';
import { tick } from 'svelte';

/** how much longer to look for the board after the line was free (a tab that mounted late) */
const LATE_MS = 2000;
/** the chats whose Board tab this assistant run already selected: once per run, so a model that keeps calling board_show cannot keep pulling the person off another tab */
const shownThisRun = new WeakMap<object, Set<string>>();
export const NOT_SWITCHED =
	'I already showed the board once this turn; I did not switch your view.';

/** only a board that really opened counts as shown: a failed or stopped first call must not stop the next one from trying */
function noteShown(run: object | undefined, chat: string): void {
	if (!run) return;

	const seen = shownThisRun.get(run) ?? new Set<string>();

	seen.add(chat);
	shownThisRun.set(run, seen);
}
/** board_hide lets ONE later board_show of the same run open the board again (one reset per run per chat): the once-per-run limit only guards against repeated pulls, and a hide is the person's own request to put it away */
/** the chats whose record a hide already reset in this run: one reset per run per chat, so show/hide/show/hide cannot keep pulling the person back to the board */
const resetThisRun = new WeakMap<object, Set<string>>();

export function forgetShown(run: object | undefined, chat: string): void {
	if (!run) return;

	const done = resetThisRun.get(run) ?? new Set<string>();

	if (done.has(chat)) return;

	done.add(chat);
	resetThisRun.set(run, done);
	shownThisRun.get(run)?.delete(chat);
}
const ok = (content: string): ToolExecutionResult => ({ content, isError: false });
const fail = (content: string): ToolExecutionResult => ({ content, isError: true });

export async function showBoard(
	chat: string | null,
	signal?: AbortSignal,
	run?: object
): Promise<ToolExecutionResult> {
	if (!chat) return fail('There is no chat yet, so there is no board to open.');

	if (deviceStore.isMobile)
		return fail(
			'This window has no side panel, so the board cannot be shown. board_read and board_edit still work on the saved board.'
		);

	if (sidePanel.boardChat !== chat)
		return fail(
			'That chat is not the one on screen, so its board cannot be opened now. board_read and board_edit still work on its saved board.'
		);

	const already = liveBoard(chat) !== undefined;

	// a call after one that already showed the board in this run only reports: the person's own tab choice stays (the board tools still work)
	if (run && shownThisRun.get(run)?.has(chat)) return ok(NOT_SWITCHED);

	sidePanel.openBoard();
	markBoard(chat);

	if (already) {
		noteShown(run, chat);

		return ok('The board is already open.');
	}

	try {
		await tick();
		await new Promise((resolve) => setTimeout(resolve, 0)); // the tab mounts and puts its opening in this chat's line

		// the line is free again once the board has opened (or given up): then the live board is there, or it is not
		await runExclusive(chat, async () => undefined, signal);

		// the tab may have mounted only after that (a slow frame): look for the registered board for a moment more
		for (let waited = 0; !liveBoard(chat) && waited < LATE_MS; waited += 50) {
			if (signal?.aborted) return fail('Stopped.');

			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	} catch (error) {
		if (error instanceof DOMException && isStopped(error)) return fail('Stopped.');

		throw error;
	}

	if (liveBoard(chat)) {
		noteShown(run, chat);

		return ok('Board opened.');
	}

	return fail(
		'The board tab was opened but the board did not finish opening. board_read and board_edit use the saved board meanwhile.'
	);
}
