/**
 * The model's four board tools (docs/plans/chat-whiteboard.md, section 5), run on this page: board_read, board_show, board_edit and board_remove. They work on the board that is open
 * (through the drawing, so undo and the person's own autosave stay right), or, when the Board tab is closed, on the chat's saved file through the store.
 * Every answer is plain words for the model. Permissions are checked before this runs (stores/agentic); nothing here throws.
 */
import { readBoard, writeBoard } from './board.service';
import { showBoard } from './board-show.service';
import { describeError } from './store-error';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import { cleanElements } from '#lib/utils/board/board-clean.ts';
import { parseEditOps } from '#lib/utils/board/board-edit-parse.ts';
import { parseBoard } from '#lib/utils/board/board-file.ts';
import { editQuestion, personsTouched } from '#lib/utils/board/board-impact.ts';
import { hasBoard, liveBoard, markBoard } from '#lib/utils/board/board-live.ts';
import { applyEdits } from '#lib/utils/board/board-ops.ts';
import { adoptOwned, hydrateOwned, ownedBy, withOwned } from '#lib/utils/board/board-owned.ts';
import { isStopped, runExclusive } from '#lib/utils/board/board-queue.ts';
import {
	parseRemoveArgs,
	removalIds,
	removalQuestion,
	type RemoveArgs,
	removeFromBoard
} from '#lib/utils/board/board-remove.ts';
import { settle } from '#lib/utils/board/board-saves.ts';
import { describeBoard } from '#lib/utils/board/board-text.ts';
import { isObject, type Json, type JsonObject, parseJson, str } from '#lib/utils/board/json.ts';

const NO_CHAT = 'There is no chat yet, so there is no board to use.';
const STOPPED = 'Stopped before the board was changed.';

/**
 * What the person agreed to on an approval card, for the one call that ran after it. A board_edit that changes the person's OWN shapes runs only for those ids; a board_remove
 * (`clear` too) removes only the ids that were on the card, never what was drawn after the card was shown.
 */
export interface BoardGrant {
	editIds?: readonly string[];
	removeIds?: readonly string[];
}

export interface BoardRun {
	grant?: BoardGrant;
	/** the Stop button: checked before anything is written */
	signal?: AbortSignal;
}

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

	if (!live) hydrateOwned(chat, text); // the record that came with the file (never read from the elements)

	const board = text === null ? { elements: [], ok: true as const } : parseBoard(text);

	if (!board.ok) return board.reason;

	return { elements: board.elements, text: live ? null : text };
}

async function save(chat: string, elements: JsonObject[], text: string | null): Promise<void> {
	const live = liveBoard(chat);
	const clean = cleanElements(elements);

	if (live) {
		live.replaceElements(JSON.stringify(clean));

		return;
	}

	// the saved file: the person's view and files are kept, the model's record is stamped on it, and what a board never draws is left out
	await writeBoard(chat, JSON.stringify(withOwned(chat, { ...fileOf(text), elements: clean })));
	settle(chat); // a "try again" for an older close would now write over this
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

const sameIds = (touched: readonly string[], allowed: readonly string[] | undefined): boolean =>
	allowed !== undefined && touched.every((id) => allowed.includes(id));

async function runBoardTool(
	name: string,
	args: JsonObject,
	chat: string,
	run: BoardRun
): Promise<ToolExecutionResult> {
	const now = await load(chat);

	if (typeof now === 'string') return fail(now);

	if (name === 'board_read')
		return {
			content: describeBoard({ elements: now.elements }, { owned: ownedBy(chat) }),
			isError: false
		};

	if (name === 'board_edit') {
		const { ops, problems } = parseEditOps(args.operations);

		if (ops.length === 0) return fail(['Nothing to do.', ...problems].join('\n'));

		const done = applyEdits(now.elements, ops, Date.now());
		const touched = personsTouched(now.elements, done.elements, ownedBy(chat));

		// the person's own drawing is changed only for the ids an approval card named; a call that was never asked about changes nothing of theirs
		if (touched.length > 0 && !sameIds(touched, run.grant?.editIds))
			return fail(
				`Not done: this would change ${touched.length} of the person's own ${touched.length === 1 ? 'shape' : 'shapes'} (a move, new words or a label taken off), and that needs their approval first. You can move and reword only what you added yourself. Ask the person.`
			);

		if (run.signal?.aborted) return fail(STOPPED);

		if (done.changed > 0) {
			const before = new Set(now.elements.map((e) => str(e.id)));
			const created = done.elements.map((e) => str(e.id)).filter((id) => !before.has(id));

			// the record first: if the write fails the ids are on it anyway, which only ever asks MORE questions later
			adoptOwned(chat, created);
			await save(chat, done.elements, now.text);
		}

		return {
			content: [...done.lines, ...problems, `${done.changed} of ${ops.length} changes made.`].join(
				'\n'
			),
			isError: done.changed === 0
		};
	}

	if (name === 'board_remove') {
		const wanted = run.grant?.removeIds
			? { clear: false, ids: [...run.grant.removeIds] }
			: parseRemoveArgs(args);

		if (typeof wanted === 'string') return fail(wanted);

		const done = removeFromBoard(now.elements, wanted, Date.now());

		if (run.signal?.aborted) return fail(STOPPED);

		if (done.removed > 0) await save(chat, done.elements, now.text);

		return { content: done.lines.join('\n'), isError: done.removed === 0 };
	}

	return fail(`${name} is not a board tool.`);
}

/**
 * Runs one board tool for `chat` (always the chat that made the call). Calls for a chat run one at a time, behind an open or closing board, so a call never reads a file
 * that is about to be replaced. Never throws.
 */
export async function executeBoardTool(
	name: string,
	rawArguments: string,
	chat: string | null,
	run: BoardRun = {}
): Promise<ToolExecutionResult> {
	if (!chat) return fail(NO_CHAT);

	// opening the tab is not in the chat's line: the tab's own opening takes the line, and the call waits for it (board-show.service.ts)
	if (name === 'board_show') return showBoard(chat, run.signal);

	const args: Json | undefined = rawArguments.trim() === '' ? {} : parseJson(rawArguments);

	if (args === undefined || !isObject(args)) return fail('The arguments were not valid JSON.');

	try {
		return await runExclusive(chat, () => runBoardTool(name, args, chat, run), run.signal);
	} catch (error) {
		if (error instanceof DOMException && isStopped(error)) return fail(STOPPED);

		return fail(describeError(error));
	}
}

/** What a card for a board call would show, and the ids it names. null when the call has nothing to ask about (or cannot run). */
export interface BoardPreview {
	ids: string[];
	question: string;
}

/** The card for a board_remove call ("Remove 3 shapes ...?") and the ids it covers right now (for `clear`, every shape on the board at this moment). */
export async function removalPlanFor(
	chat: string | null,
	rawArguments: string,
	signal?: AbortSignal
): Promise<BoardPreview | null> {
	if (!chat) return null;

	const args: Json | undefined = parseJson(rawArguments.trim() === '' ? '{}' : rawArguments);
	const wanted: RemoveArgs | string = parseRemoveArgs(args);

	if (typeof wanted === 'string') return null;

	try {
		return await runExclusive(
			chat,
			async () => {
				const now = await load(chat);

				return typeof now === 'string'
					? null
					: {
							ids: removalIds(now.elements, wanted),
							question: removalQuestion(now.elements, wanted)
						};
			},
			signal
		);
	} catch (error) {
		// null here is safe: the call asks at its own level, with the card's generic question, and the tool re-reads the board when it runs
		console.warn(
			'board_remove gate could not read the board:',
			error instanceof Error ? `${error.name}: ${error.message.slice(0, 120)}` : 'not an Error'
		);

		return null;
	}
}

/** The question on the approval card for a board_remove call, or null when the call is not one that can run. */
export async function removalQuestionFor(
	chat: string | null,
	rawArguments: string
): Promise<string | null> {
	return (await removalPlanFor(chat, rawArguments))?.question ?? null;
}

/** What the gate learned about a board_edit: it touches none of the person's shapes, it touches some (the card), or it could not be checked (never the same as "none"). */
export type EditPlan =
	| { kind: 'asks'; plan: BoardPreview & { touched: string[] } }
	| { kind: 'none' }
	| { kind: 'unchecked' };

/** One look at the board for a board_edit, inside the chat's line. Throws when the board cannot be read (still opening, gone) or the line gives up. */
async function lookAtEdit(
	chat: string,
	args: JsonObject,
	signal: AbortSignal | undefined
): Promise<EditPlan> {
	return runExclusive(
		chat,
		async (): Promise<EditPlan> => {
			const now = await load(chat);

			if (typeof now === 'string') throw new Error(now);

			const { ops } = parseEditOps(args.operations);
			const done = applyEdits(now.elements, ops, 0);
			const touched = personsTouched(now.elements, done.elements, ownedBy(chat));

			return touched.length === 0
				? { kind: 'none' }
				: {
						kind: 'asks',
						plan: {
							ids: touched,
							question: editQuestion(now.elements, done.elements, touched),
							touched
						}
					};
		},
		signal
	);
}

/**
 * For a board_edit: the person's own shapes it would change with the card's question ('asks'), 'none' when it changes none of theirs (or cannot run at all: no chat, arguments
 * that are not JSON, which the tool itself refuses), or 'unchecked' when the board could not be looked at. 'unchecked' is NOT 'none': the caller must not let the call through on it.
 * A look that fails for a reason other than the call being stopped is made once more (the board's own opening may have been holding the chat's line).
 */
export async function editPlanFor(
	chat: string | null,
	rawArguments: string,
	signal?: AbortSignal
): Promise<EditPlan> {
	if (!chat) return { kind: 'none' };

	const args: Json | undefined = parseJson(rawArguments.trim() === '' ? '{}' : rawArguments);

	if (!isObject(args)) return { kind: 'none' };

	for (let attempt = 1; ; attempt++) {
		try {
			return await lookAtEdit(chat, args, signal);
		} catch (error) {
			const stopped = error instanceof DOMException && isStopped(error);

			if (!stopped && attempt === 1 && !signal?.aborted) continue;

			// the error's name and message only (a message may be a board's own words for a damaged file, never the board's text)
			console.warn(
				'board_edit gate could not check the board:',
				error instanceof Error ? `${error.name}: ${error.message.slice(0, 120)}` : 'not an Error'
			);

			return { kind: 'unchecked' };
		}
	}
}
