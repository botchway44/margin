/**
 * The model's three board tools (docs/plans/chat-whiteboard.md, section 5), run on this page: board_read, board_edit and board_remove. They work on the board that is open
 * (through the drawing, so undo and the person's own autosave stay right), or, when the Board tab is closed, on the chat's saved file through the store.
 * Every answer is plain words for the model. Permissions are checked before this runs (stores/agentic); nothing here throws.
 */
import { readBoard, writeBoard } from './board.service';
import { describeError } from './store-error';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import { parseEditOps } from '#lib/utils/board/board-edit-parse.ts';
import { parseBoard } from '#lib/utils/board/board-file.ts';
import { hasBoard, liveBoard, markBoard } from '#lib/utils/board/board-live.ts';
import { applyEdits } from '#lib/utils/board/board-ops.ts';
import {
	parseRemoveArgs,
	removalQuestion,
	removeFromBoard
} from '#lib/utils/board/board-remove.ts';
import { describeBoard } from '#lib/utils/board/board-text.ts';
import { isObject, type Json, type JsonObject, parseJson } from '#lib/utils/board/json.ts';

const NO_CHAT = 'There is no chat yet, so there is no board to use.';
const fail = (content: string): ToolExecutionResult => ({ content, isError: true });

/** The saved file as an object (so a write keeps what is not the elements: the view, the files), or an empty board. */
function fileOf(text: string | null): JsonObject {
	const data: Json | undefined = text === null ? undefined : parseJson(text);

	return isObject(data)
		? data
		: { appState: {}, files: {}, source: 'margin', type: 'excalidraw', version: 2 };
}

/** The elements now (the open board's, or the saved file's) and the file text they came from (null: the board is open, or nothing is saved). */
async function load(
	chat: string
): Promise<{ elements: JsonObject[]; text: string | null } | string> {
	const live = liveBoard(chat);
	const text = live ? live.elementsText() : (await readBoard(chat)).text;
	const board = text === null ? { elements: [], ok: true as const } : parseBoard(text);

	if (!board.ok) return board.reason;

	return { elements: board.elements, text: live ? null : text };
}

async function save(chat: string, elements: JsonObject[], text: string | null): Promise<void> {
	const live = liveBoard(chat);
	const list = JSON.stringify(elements);

	if (live) {
		live.replaceElements(list);

		return;
	}

	await writeBoard(chat, JSON.stringify({ ...fileOf(text), elements }));
}

/** Notes that the chat has a board when the store has its file (so the tools are offered in a chat whose Board tab is closed). Never throws. */
export async function noteBoardChat(chat: string): Promise<void> {
	if (hasBoard(chat)) return;

	try {
		if ((await readBoard(chat)).text !== null) markBoard(chat);
	} catch {
		// the store does not answer: the tools wait for the next request
	}
}

export async function executeBoardTool(
	name: string,
	rawArguments: string,
	chat: string | null
): Promise<ToolExecutionResult> {
	if (!chat) return fail(NO_CHAT);

	const args: Json | undefined = rawArguments.trim() === '' ? {} : parseJson(rawArguments);

	if (args === undefined || !isObject(args)) return fail('The arguments were not valid JSON.');

	try {
		const now = await load(chat);

		if (typeof now === 'string') return fail(now);

		if (name === 'board_read')
			return { content: describeBoard({ elements: now.elements }), isError: false };

		if (name === 'board_edit') {
			const { ops, problems } = parseEditOps(args.operations);

			if (ops.length === 0) return fail(['Nothing to do.', ...problems].join('\n'));

			const done = applyEdits(now.elements, ops, Date.now());

			if (done.changed > 0) await save(chat, done.elements, now.text);

			return {
				content: [
					...done.lines,
					...problems,
					`${done.changed} of ${ops.length} changes made.`
				].join('\n'),
				isError: done.changed === 0
			};
		}

		if (name === 'board_remove') {
			const wanted = parseRemoveArgs(args);

			if (typeof wanted === 'string') return fail(wanted);

			const done = removeFromBoard(now.elements, wanted, Date.now());

			if (done.removed > 0) await save(chat, done.elements, now.text);

			return { content: done.lines.join('\n'), isError: done.removed === 0 };
		}

		return fail(`${name} is not a board tool.`);
	} catch (error) {
		return fail(describeError(error));
	}
}

/** The question on the approval card for a board_remove call ("Remove 3 shapes from this chat's board: ...?"), or null when the call is not one that can run. */
export async function removalQuestionFor(
	chat: string | null,
	rawArguments: string
): Promise<string | null> {
	if (!chat) return null;

	const args: Json | undefined = parseJson(rawArguments.trim() === '' ? '{}' : rawArguments);
	const wanted = parseRemoveArgs(args);

	if (typeof wanted === 'string') return null;

	try {
		const now = await load(chat);

		return typeof now === 'string' ? null : removalQuestion(now.elements, wanted);
	} catch {
		return null;
	}
}
