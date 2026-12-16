import { isDeleted, isSafeId, kindOf } from './board-file.ts';
import { Working } from './board-state.ts';
import { quoted } from './board-text.ts';
import { isObject, type Json, type JsonObject, str } from './json.ts';

export interface RemoveArgs {
	/** take away everything */
	clear: boolean;
	ids: string[];
}

export interface RemoveResult {
	elements: JsonObject[];
	lines: string[];
	/** the ids that are not on the board (or were already gone) */
	missing: string[];
	/** how many shapes, arrows and texts were taken away (a label goes with its shape and is not counted) */
	removed: number;
}

const NAME_MAX = 40;

/** The arguments of a board_remove call, or a plain reason they cannot be used. Never throws. */
export function parseRemoveArgs(raw: Json | undefined): RemoveArgs | string {
	if (!isObject(raw)) return 'board_remove needs ids (a list of element ids) or clear: true.';

	const clear = raw.clear === true;
	const list = raw.ids;

	if (list !== undefined && !Array.isArray(list)) return 'ids must be a list of element ids.';

	const given: Json[] = list ?? [];
	const good = given.filter((id): id is string => typeof id === 'string' && isSafeId(id));
	const ids = [...new Set(good)];

	if (good.length < given.length)
		return `${given.length - good.length} of the ids are not element ids (letters, digits, _ and -).`;

	if (!clear && ids.length === 0)
		return 'Name the ids to remove, or pass clear: true to empty the board.';

	return { clear, ids };
}

/**
 * Take elements off the board. Each one is marked deleted (Excalidraw keeps them so undo works), its label goes with it, and an arrow that was joined to it is let go
 * but stays. An id that is not on the board is reported in `missing` and changes nothing. Pure.
 */
export function removeFromBoard(
	elements: readonly JsonObject[],
	args: RemoveArgs,
	now: number
): RemoveResult {
	const work = new Working(elements, now);
	const targets = removalIds(elements, args);
	const missing: string[] = [];

	let removed = 0;

	for (const id of targets) {
		const target = id === '' ? undefined : work.live(id);

		if (!target) {
			missing.push(id);

			continue;
		}

		const label = work.label(id);

		if (label) work.patch(str(label.id), { isDeleted: true });

		work.patch(id, { isDeleted: true });
		removed++;

		for (const other of work.list.filter((e) => !isDeleted(e) && str(e.type) === 'arrow')) {
			const start = isObject(other.startBinding) && str(other.startBinding.elementId) === id;
			const end = isObject(other.endBinding) && str(other.endBinding.elementId) === id;

			if (start || end)
				work.patch(str(other.id), {
					...(start ? { startBinding: null } : {}),
					...(end ? { endBinding: null } : {})
				});
		}
	}

	const lines = [
		`removed ${removed}`,
		...(missing.length > 0 ? [`not on the board: ${missing.map((m) => quoted(m)).join(', ')}`] : [])
	];

	return { elements: work.saved(), lines, missing, removed };
}

/** The ids a removal takes right now: the ones asked for that are on the board, or (clear) every top-level shape on it. What is drawn after this is not in the list. */
export function removalIds(elements: readonly JsonObject[], args: RemoveArgs): string[] {
	const work = new Working(elements, 0);

	return args.clear
		? work.list
				.filter((e) => !isDeleted(e) && str(e.containerId) === '' && str(e.id) !== '')
				.map((e) => str(e.id))
		: args.ids;
}

/** The question on the approval card, in the person's own words: "Remove 3 shapes from this chat's board: "Cache", "Queue", 1 arrow?". Names are quoted and cut. */
export function removalQuestion(elements: readonly JsonObject[], args: RemoveArgs): string {
	const work = new Working(elements, 0);
	const live = work.list.filter((e) => !isDeleted(e) && str(e.containerId) === '');

	if (args.clear)
		return `Clear the whole board (${live.length} ${live.length === 1 ? 'shape' : 'shapes'})?`;

	const found = args.ids.map((id) => work.live(id)).filter((e): e is JsonObject => e !== undefined);
	const arrows = found.filter((e) => kindOf(e) === 'arrow' || kindOf(e) === 'line').length;
	const shapes = found.filter((e) => kindOf(e) !== 'arrow' && kindOf(e) !== 'line');
	const names = shapes
		.map((e) => work.label(str(e.id)) ?? e)
		.map((e) => str(e.text))
		.filter((t) => t !== '')
		.slice(0, 3)
		.map((t) => quoted(t.slice(0, NAME_MAX)));
	const parts = [
		...names,
		...(arrows > 0 ? [`${arrows} ${arrows === 1 ? 'arrow' : 'arrows'}`] : [])
	];

	return `Remove ${found.length} ${found.length === 1 ? 'shape' : 'shapes'} from this chat's board${parts.length > 0 ? `: ${parts.join(', ')}` : ''}?`;
}
