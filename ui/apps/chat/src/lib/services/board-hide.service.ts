/**
 * `board_hide`: closes THIS chat's Board tab in the side panel, the same close as the person's own (the board saves what is waiting as it unmounts: the save holds the chat's
 * line, utils/board/board-queue.ts). It acts only on the CALLING chat, and only when that chat is the one on screen. It waits for that save to finish before it answers, so the
 * model's next call (board_read, board_edit) finds the drawing as saved. The drawing is never deleted. A hide also lets a later board_show of the same run open the board again.
 */
import { forgetShown } from './board-show.service';
import { deviceStore } from '#lib/stores/device.svelte.ts';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import { liveBoard } from '#lib/utils/board/board-live.ts';
import { isStopped, runExclusive } from '#lib/utils/board/board-queue.ts';
import { tick } from 'svelte';

const ok = (content: string): ToolExecutionResult => ({ content, isError: false });
const fail = (content: string): ToolExecutionResult => ({ content, isError: true });

export async function hideBoard(
	chat: string | null,
	signal?: AbortSignal,
	run?: object
): Promise<ToolExecutionResult> {
	if (!chat) return fail('There is no chat yet, so there is no board to close.');

	if (deviceStore.isMobile)
		return fail('This window has no side panel, so there is no board tab to close.');

	if (sidePanel.boardChat !== chat)
		return fail(
			'That chat is not the one on screen, so its board tab cannot be closed now. board_read and board_edit still work on its saved board.'
		);

	if (!sidePanel.closeBoard()) return ok('The board is not open.');

	forgetShown(run, chat);

	try {
		await tick();
		await new Promise((resolve) => setTimeout(resolve, 0)); // the tab unmounts and puts its closing (the save) in this chat's line

		// the line is free again once the board has saved and let go
		await runExclusive(chat, async () => undefined, signal);
	} catch (error) {
		if (error instanceof DOMException && isStopped(error))
			return fail('Stopped. The board tab was closed; the drawing is saved by the close.');

		throw error;
	}

	if (liveBoard(chat))
		return fail('The board tab was closed but the board did not finish closing. The drawing is kept.');

	return ok('Board closed. The drawing is saved.');
}
