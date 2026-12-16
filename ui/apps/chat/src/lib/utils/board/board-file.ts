import { isObject, type Json, type JsonObject, parseJson, str } from './json.ts';

export const BOARD_LIMITS: Readonly<
	Record<
		| 'MAX_ELEMENTS'
		| 'MAX_FILE_CHARS'
		| 'MAX_ID'
		| 'MAX_LABEL'
		| 'MAX_OPS'
		| 'MAX_READ_CHARS'
		| 'MAX_READ_ELEMENTS',
		number
	>
> = {
	/** the most elements a board holds for the tools: more is refused, not cut, so nothing is lost on save */
	MAX_ELEMENTS: 5000,
	/** the size of a board file the store saves (the store checks it too) */
	MAX_FILE_CHARS: 5_000_000,
	MAX_ID: 40,
	MAX_LABEL: 200,
	/** the most operations in one board_edit */
	MAX_OPS: 50,
	MAX_READ_CHARS: 20_000,
	/** the most elements and characters board_read tells the model about */
	MAX_READ_ELEMENTS: 500
};

export type BoardParse =
	| { dropped: number; elements: JsonObject[]; ok: true }
	| { ok: false; reason: string };

/**
 * The elements of a board, from the text of a board file (`{"type":"excalidraw","elements":[...]}`), a bare list, or JSON that is already read.
 * Never throws: a file that does not parse, is too big or is not a board is `ok: false` with a reason in plain words. A list entry that is not an object, or
 * has no `type`, is dropped and counted. An entry with no `id` is kept (the person drew it) but nothing can address it.
 */
export function parseBoard(input: Json | string): BoardParse {
	let data: Json | undefined;

	if (typeof input === 'string') {
		if (input.length > BOARD_LIMITS.MAX_FILE_CHARS)
			return { ok: false, reason: 'The board file is too big to read.' };

		data = parseJson(input);

		if (data === undefined) return { ok: false, reason: 'The board file is not valid JSON.' };
	} else {
		data = input;
	}

	const list = Array.isArray(data) ? data : isObject(data) ? data.elements : undefined;

	if (!Array.isArray(list)) return { ok: false, reason: 'The board file has no list of elements.' };

	// deleted elements are only undo history: a board that is over the cap because of them is still opened, without them
	const kept =
		list.length > BOARD_LIMITS.MAX_ELEMENTS
			? list.filter((e) => !(isObject(e) && isDeleted(e)))
			: list;

	if (kept.length > BOARD_LIMITS.MAX_ELEMENTS)
		return { ok: false, reason: `The board has more than ${BOARD_LIMITS.MAX_ELEMENTS} elements.` };

	const elements: JsonObject[] = [];

	let dropped = 0;

	for (const item of kept) {
		if (isObject(item) && str(item.type) !== '') elements.push(item);
		else dropped++;
	}

	return { dropped, elements, ok: true };
}

export const isDeleted = (element: JsonObject): boolean => element.isDeleted === true;

const SAFE_ID = /^[A-Za-z0-9_-]{1,40}$/;

/** The element's id when it is one the tools can name (letters, digits, _ and -, at most 40), else ''. */
export function addressableId(element: JsonObject): string {
	const id = str(element.id);

	return SAFE_ID.test(id) ? id : '';
}

export const isSafeId = (id: string): boolean => SAFE_ID.test(id);

/** What an element is, in the words the model and the person use. */
export function kindOf(element: JsonObject): string {
	switch (str(element.type)) {
		case 'rectangle':
			return 'box';
		case 'ellipse':
		case 'diamond':
		case 'arrow':
		case 'line':
		case 'text':
		case 'image':
		case 'frame':
			return str(element.type);
		case 'freedraw':
			return 'freehand';
		default:
			return 'other';
	}
}

/** The text of a shape's label: the live text elements that sit inside it (containerId). Last one wins; '' when it has none. */
export function labelsByContainer(elements: readonly JsonObject[]): Map<string, string> {
	const out = new Map<string, string>();

	for (const element of elements) {
		const container = str(element.containerId);

		if (str(element.type) === 'text' && container !== '' && !isDeleted(element))
			out.set(container, str(element.text));
	}

	return out;
}
