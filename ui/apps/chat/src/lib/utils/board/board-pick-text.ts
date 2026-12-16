/**
 * What a card for selected shapes says (docs/plans/board-ask.md 2): a summary a person can read on the card, then one line per selected shape in board_read's form, the arrows that
 * leave the selection, and the groups. Pure: it reads the board's elements (JSON text) and the selected ids, and gives plain lines, never raw JSON. Every word of a label goes through
 * `quoted()` (cleaned, cut, JSON-quoted), and the whole quote is fenced later by services/ask-parts.ts: a board is somebody else's data and may be hostile.
 */
import { addressableId, isDeleted, kindOf, labelsByContainer, parseBoard } from './board-file.ts';
import { quoted } from './board-text.ts';
import { isObject, type Json, type JsonObject, str } from './json.ts';

export const PICK_LIMITS: Readonly<
	Record<'MAX_CONNECTIONS' | 'MAX_GROUPS' | 'MAX_LISTED' | 'MAX_NAMED', number>
> = {
	MAX_CONNECTIONS: 20,
	MAX_GROUPS: 20,
	MAX_LISTED: 50,
	/** how many labels the summary line names */
	MAX_NAMED: 3
};

export interface PickQuote {
	/** a line was left out for a cap */
	cut: boolean;
	/** the shapes the card is about: a shape's own label does not count, an arrow does */
	count: number;
	quote: string;
}

const idOf = (element: JsonObject): string => addressableId(element) || '-';
const noun = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * The live elements the ids mean, in drawing order. An id of a deleted or missing element is ignored (the selection can still hold what the model just removed), and the
 * id of a label stands for the shape that holds it.
 */
export function resolveSelection(live: readonly JsonObject[], ids: Iterable<string>): JsonObject[] {
	const byId = new Map(live.map((e) => [str(e.id), e]));
	const picked = new Set<string>();

	for (const id of ids) {
		const element = byId.get(id);

		if (!element) continue;

		const container = str(element.containerId);

		picked.add(str(element.type) === 'text' && byId.has(container) ? container : id);
	}

	return live.filter((e) => picked.has(str(e.id)));
}

/** The id an arrow is joined to at `key` (startBinding or endBinding), or ''. */
function boundId(arrow: JsonObject, key: string): string {
	const binding: Json | undefined = arrow[key];

	return isObject(binding) ? str(binding.elementId) : '';
}

function groupLines(picked: readonly JsonObject[]): string[] {
	const groups = new Map<string, string[]>();

	for (const element of picked) {
		const ids: Json = element.groupIds ?? [];

		if (!Array.isArray(ids)) continue;

		for (const group of ids)
			if (typeof group === 'string' && group !== '')
				groups.set(group, [...(groups.get(group) ?? []), idOf(element)]);
	}

	return [...groups].map(([group, members]) => `group ${quoted(group)}: ${members.join(', ')}`);
}

/**
 * The quote for the selected shapes, or null when none of the ids is a live shape (all gone, or an empty selection).
 * Caps: 50 listed shapes, 20 connection lines and 20 groups, each with a "N more not listed" line, and `cut` set.
 */
export function pickQuote(elementsText: string, ids: Iterable<string>): PickQuote | null {
	const board = parseBoard(elementsText);

	if (!board.ok) return null;

	const live = board.elements.filter((e) => !isDeleted(e));
	const picked = resolveSelection(live, ids);

	if (picked.length === 0) return null;

	const byId = new Map(live.map((e) => [str(e.id), e]));
	const pickedIds = new Set(picked.map((e) => str(e.id)));
	const labels = labelsByContainer(live);
	const nameOf = (element: JsonObject): string => {
		const label =
			str(element.type) === 'text' ? str(element.text) : (labels.get(str(element.id)) ?? '');

		return label === '' ? '' : ` ${quoted(label)}`;
	};
	/** one end of an arrow: its id, and when it is not in the selection its words and "(not selected)"; `named`: a selected end is named by its words too */
	const end = (arrow: JsonObject, key: string, named: boolean): string => {
		const id = boundId(arrow, key);
		const target = byId.get(id);

		if (!target) return '(free)';

		if (pickedIds.has(id)) return named ? `${idOf(target)}${nameOf(target)}` : idOf(target);

		return `${idOf(target)}${nameOf(target)} (not selected)`;
	};
	const lines: string[] = [];
	const names: string[] = [];

	let arrows = 0;
	let freehand = 0;
	let listed = 0;
	let hidden = 0;

	for (const element of picked) {
		const kind = kindOf(element);

		if (kind === 'freehand') {
			freehand++;

			continue;
		}

		if (kind === 'arrow') arrows++;
		else if (nameOf(element) !== '') names.push(nameOf(element).trim());

		if (listed >= PICK_LIMITS.MAX_LISTED) {
			hidden++;

			continue;
		}

		listed++;

		const ends =
			kind === 'arrow'
				? ` ${end(element, 'startBinding', false)} -> ${end(element, 'endBinding', false)}`
				: '';

		lines.push(`[${idOf(element)}] ${kind}${nameOf(element)}${ends}`);
	}

	if (hidden > 0) lines.push(`${hidden} more selected, not listed`);

	if (freehand > 0)
		lines.push(
			`${noun(freehand, 'freehand stroke', 'freehand strokes')} (drawn by hand, not listed)`
		);

	// arrows that are not selected but touch a selected shape: the model sees what the shapes are joined to
	const joined = live.filter(
		(e) =>
			kindOf(e) === 'arrow' &&
			!pickedIds.has(str(e.id)) &&
			(pickedIds.has(boundId(e, 'startBinding')) || pickedIds.has(boundId(e, 'endBinding')))
	);

	for (const arrow of joined.slice(0, PICK_LIMITS.MAX_CONNECTIONS))
		lines.push(
			`connected: [${idOf(arrow)}] ${end(arrow, 'startBinding', true)} -> ${end(arrow, 'endBinding', true)}`
		);

	if (joined.length > PICK_LIMITS.MAX_CONNECTIONS)
		lines.push(`${joined.length - PICK_LIMITS.MAX_CONNECTIONS} more connections not listed`);

	const groups = groupLines(picked);

	lines.push(...groups.slice(0, PICK_LIMITS.MAX_GROUPS));

	if (groups.length > PICK_LIMITS.MAX_GROUPS)
		lines.push(`${groups.length - PICK_LIMITS.MAX_GROUPS} more groups not listed`);

	const more = names.length - PICK_LIMITS.MAX_NAMED;
	const parts = [
		...names.slice(0, PICK_LIMITS.MAX_NAMED),
		...(more > 0 ? [`${more} more named`] : []),
		...(arrows > 0 ? [noun(arrows, 'arrow', 'arrows')] : []),
		...(freehand > 0 ? [noun(freehand, 'freehand stroke', 'freehand strokes')] : [])
	];
	const head = noun(picked.length, 'shape', 'shapes');
	const cut =
		hidden > 0 ||
		joined.length > PICK_LIMITS.MAX_CONNECTIONS ||
		groups.length > PICK_LIMITS.MAX_GROUPS;

	return {
		count: picked.length,
		cut,
		quote: [parts.length > 0 ? `${head}: ${parts.join(', ')}` : head, ...lines].join('\n')
	};
}
