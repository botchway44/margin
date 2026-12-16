import { isObject, type JsonObject } from './json.ts';
import { FORBIDDEN_TYPES } from '#lib/components/app/board/board-safe.ts';

/**
 * Elements that are safe to put in a chat's board FILE, whoever wrote them (a template, the model, a damaged file): no `iframe` or `embeddable` (Excalidraw would draw a page from them),
 * no `link`, and no `customData.generationData` (the HTML an iframe draws). The same list when there was nothing to take out. Pure.
 */
export function cleanElements(elements: readonly JsonObject[]): JsonObject[] {
	return elements
		.filter((e) => !FORBIDDEN_TYPES.includes(typeof e.type === 'string' ? e.type : ''))
		.map((e) => {
			const data = e.customData;
			const hasData = isObject(data) && 'generationData' in data;

			if (e.link === null || e.link === undefined) {
				if (!hasData) return e;
			}

			const copy: JsonObject = { ...e, link: null };

			if (isObject(data) && hasData) {
				copy.customData = Object.fromEntries(
					Object.entries(data).filter(([key]) => key !== 'generationData')
				);
			}

			return copy;
		});
}

const FILE_KEYS = ['type', 'version', 'source', 'appState', 'files'];

/** A board file for a template's starter layout: ONLY the keys of a board (type, version, source, appState, files) and the cleaned elements. Nothing else a template carries is written, above all not `modelIds`. */
export function layoutFile(layout: JsonObject, elements: JsonObject[]): JsonObject {
	return {
		...Object.fromEntries(Object.entries(layout).filter(([key]) => FILE_KEYS.includes(key))),
		elements
	};
}
