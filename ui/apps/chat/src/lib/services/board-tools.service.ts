/**
 * The model's five board tools (docs/plans/chat-whiteboard.md, section 5), run on this page: board_read, board_show, board_hide, board_edit and board_remove. They work on the board that is open
 * (through the drawing, so undo and the person's own autosave stay right), or, when the Board tab is closed, on the chat's saved file through the store.
 * Every answer is plain words for the model. Permissions are checked before this runs (stores/agentic); nothing here throws.
 */
import { readBoard, writeBoard } from './board.service';
import { confirmLanded } from './board-confirm';
import { hideBoard } from './board-hide.service';
import { showBoard } from './board-show.service';
import { describeError } from './store-error';
import type { ToolExecutionResult } from '#lib/types/index.ts';
import { cleanElements } from '#lib/utils/board/board-clean.ts';
import { parseEditOps } from '#lib/utils/board/board-edit-parse.ts';
import { parseBoard } from '#lib/utils/board/board-file.ts';
import { editQuestion, personsTouched } from '#lib/utils/board/board-impact.ts';
import { hasBoard, liveBoard, markBoard } from '#lib/utils/board/board-live.ts';
import { applyEdits } from '#lib/utils/board/board-ops.ts';
import {
	adoptOwned,
	hydrateOwned,
	ownedBy,
	pruneOwned,
	withOwned
} from '#lib/utils/board/board-owned.ts';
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
export const STOPPED = 'Stopped before the board was changed.';

/**
 * What the person agreed to on an approval card, for the one call that ran after it. A board_edit that changes the person's OWN shapes runs only for those ids; a board_remove
 * (`clear` too) removes only the ids that were on the card, never what was drawn after the card was shown.
 */
export interface BoardGrant {
	/** this chat's "Allow removals" is on: the person's own shapes may change, and a removal takes what is on the board when it runs */
	chatRemovals?: boolean;
	editIds?: readonly string[];
	removeIds?: readonly string[];
}

export interface BoardRun {
	grant?: BoardGrant;
	/** the Stop button: checked before anything is written */
	signal?: AbortSignal;
	/** one object per assistant run (the same for every call of the run; `signal` is per call, and the chat's abort controller outlives runs): board_show selects the tab once per run */
	run?: object;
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

	if (live) pruneOwned(chat, board.elements); // a shape the person deleted on the open board is no longer the model's

	return { elements: board.elements, text: live ? null : text };
}

/** What a save adds to the answer when the store was slow but the change did land (see confirmLanded). */
const LATE = 'The save was slow, but it did land.';

/** Saves; true when the write timed out or failed yet the file has the change (so it is NOT a failure). Throws when the change is not there. */
async function save(chat: string, elements: JsonObject[], text: string | null): Promise<boolean> {
	const live = liveBoard(chat);
	const clean = cleanElements(elements);

	if (live) {
		live.replaceElements(JSON.stringify(clean));

		return false;
	}

	// the saved file: the person's view and files are kept, the model's record is stamped on it, and what a board never draws is left out
	try {
		await writeBoard(chat, JSON.stringify(withOwned(chat, { ...fileOf(text), elements: clean })));
	} catch (error) {
		// the write may have finished after the page gave up on it: look before telling the model it failed (a retry would add the same boxes twice)
		if (!(await confirmLanded(chat, clean))) throw error;

		settle(chat);

		return true;
	}

	settle(chat); // a "try again" for an older close would now write over this

	return false;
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
		if (touched.length > 0 && !run.grant?.chatRemovals && !sameIds(touched, run.grant?.editIds))
			return fail(
				`Not done: this would change ${touched.length} of the person's own ${touched.length === 1 ? 'shape' : 'shapes'} (a move, new words or a label taken off), and that needs their approval first. You can move and reword only what you added yourself. Ask the person.`
			);

		if (run.signal?.aborted) return fail(STOPPED);

		let late = false;

		if (done.changed > 0) {
			const before = new Set(now.elements.map((e) => str(e.id)));
			const created = done.elements.map((e) => str(e.id)).filter((id) => !before.has(id));

			// the record first: if the write fails the ids are on it anyway, which only ever asks MORE questions later
			adoptOwned(chat, created);
			late = await save(chat, done.elements, now.text);
			pruneOwned(chat, done.elements); // a delete op in the same call
		}

		return {
			content: [
				...done.lines,
				...problems,
				`${done.changed} of ${ops.length} changes made.`,
				...(late ? [LATE] : [])
			].join('\n'),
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

		let late = false;

		if (done.removed > 0) {
			late = await save(chat, done.elements, now.text);
			// what the model took off is no longer its record: an id imported later is the person's
			pruneOwned(chat, done.elements);
		}

		return {
			content: [...done.lines, ...(late ? [LATE] : [])].join('\n'),
			isError: done.removed === 0
		};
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
	if (name === 'board_show') return showBoard(chat, run.signal, run.run);

	// closing the tab is not in the chat's line either: the board's own closing takes the line and saves, and the call waits for it (board-hide.service.ts)
	if (name === 'board_hide') return hideBoard(chat, run.signal, run.run);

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

/** One look at the board by the gate: what it found, or why it found nothing (never read a failed look as "nothing to ask about"). */
export type Look<T> =
	| { kind: 'failed' } // could not read it, twice (still opening, gone): a transient failure
	| { kind: 'found'; value: T }
	| { kind: 'reason'; reason: string } // the board is unusable as it is (not JSON, too big, too many shapes): permanent, the reason is the person's words
	| { kind: 'stopped' }; // the call was stopped (Stop, or the harness's time limit) while it waited: no retry, no warning

/** Looks at the board inside the chat's line. A failed read is made once more (the board's own opening may have been holding the line), unless the call was stopped. */
async function lookAtBoard<T>(
	chat: string,
	signal: AbortSignal | undefined,
	read: (now: { elements: JsonObject[] }) => T
): Promise<Look<T>> {
	for (let attempt = 1; ; attempt++) {
		try {
			const out = await runExclusive(
				chat,
				async (): Promise<Look<T>> => {
					const now = await load(chat);

					return typeof now === 'string'
						? { kind: 'reason', reason: now }
						: { kind: 'found', value: read(now) };
				},
				signal
			);

			return out;
		} catch (error) {
			if (error instanceof DOMException && isStopped(error)) return { kind: 'stopped' };

			if (attempt === 1 && !signal?.aborted) continue;

			// the error's name and message only (a message may be a board's own words for a damaged file, never the board's text)
			console.warn(
				'a board gate could not read the board:',
				error instanceof Error ? `${error.name}: ${error.message.slice(0, 120)}` : 'not an Error'
			);

			return { kind: 'failed' };
		}
	}
}

/** What the gate learned about a board_remove call: the card and the ids it freezes, or why there is none. `none`: nothing to freeze (no chat, arguments the tool itself refuses). */
export type RemovalPlan = Look<BoardPreview> | { kind: 'none' };

/** The card for a board_remove call ("Remove 3 shapes ...?") and the ids it covers right now (for `clear`, every shape on the board at this moment). */
export async function removalPlanFor(
	chat: string | null,
	rawArguments: string,
	signal?: AbortSignal
): Promise<RemovalPlan> {
	if (!chat) return { kind: 'none' };

	const args: Json | undefined = parseJson(rawArguments.trim() === '' ? '{}' : rawArguments);
	const wanted: RemoveArgs | string = parseRemoveArgs(args);

	if (typeof wanted === 'string') return { kind: 'none' };

	return lookAtBoard(chat, signal, (now) => ({
		ids: removalIds(now.elements, wanted),
		question: removalQuestion(now.elements, wanted)
	}));
}

/** The question on the approval card for a board_remove call, or null when the call is not one that can run. */
export async function removalQuestionFor(
	chat: string | null,
	rawArguments: string
): Promise<string | null> {
	const plan = await removalPlanFor(chat, rawArguments);

	return plan.kind === 'found' ? plan.value.question : null;
}

/** What the gate learned about a board_edit: it touches none of the person's shapes (`none`, also for a call that cannot run at all), it touches some (the card), or the board could not be looked at (never the same as "none"). */
export type EditPlan = Look<BoardPreview & { touched: string[] }> | { kind: 'none' };

/** For a board_edit: the person's own shapes it would change with the card's question, or why that is not known. */
export async function editPlanFor(
	chat: string | null,
	rawArguments: string,
	signal?: AbortSignal
): Promise<EditPlan> {
	if (!chat) return { kind: 'none' };

	const args: Json | undefined = parseJson(rawArguments.trim() === '' ? '{}' : rawArguments);

	if (!isObject(args)) return { kind: 'none' };

	const look = await lookAtBoard(chat, signal, (now) => {
		const { ops } = parseEditOps(args.operations);
		const done = applyEdits(now.elements, ops, 0);
		const touched = personsTouched(now.elements, done.elements, ownedBy(chat));

		return touched.length === 0
			? null
			: { ids: touched, question: editQuestion(now.elements, done.elements, touched), touched };
	});

	if (look.kind !== 'found') return look;

	return look.value === null ? { kind: 'none' } : { kind: 'found', value: look.value };
}
