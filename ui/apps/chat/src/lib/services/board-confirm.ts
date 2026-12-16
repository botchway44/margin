/**
 * After a saved-file write failed (most often: the page gave up after 10 s while the store was still writing), the model must not be told "failed" if the change landed:
 * a retry without ids would add the same boxes twice. So the file is read back, after a short wait, and compared with what was meant to be written.
 * (The open board has no such gap: the live path changes the drawing in memory. The 15 s open timeout in Board.svelte only decides whether the board tab opens; it writes nothing.)
 */
import { readBoard } from './board.service';
import { parseBoard } from '#lib/utils/board/board-file.ts';
import type { JsonObject } from '#lib/utils/board/json.ts';

/** how long to give a slow write to finish before reading the file back */
export const CONFIRM_WAIT_MS = 1500;

/** true when the saved file holds exactly these elements (same ids, same content, same deleted marks). Never throws: a file that cannot be read is "not landed". */
export async function confirmLanded(
	chat: string,
	intended: readonly JsonObject[]
): Promise<boolean> {
	try {
		await new Promise((resolve) => setTimeout(resolve, CONFIRM_WAIT_MS));

		const { text } = await readBoard(chat);
		const saved = text === null ? undefined : parseBoard(text);

		if (!saved?.ok || saved.elements.length !== intended.length) return false;

		return intended.every((e, i) => JSON.stringify(e) === JSON.stringify(saved.elements[i]));
	} catch {
		return false;
	}
}
