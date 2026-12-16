/**
 * Plain JSON as a type, so a board file can be read without `any`, `unknown` or a cast: `JSON.parse` is assigned to a `Json` and then narrowed with `typeof`.
 * A board is somebody else's data (a pasted drawing, a damaged file), so every reader here treats each field as maybe missing or the wrong kind.
 */
export type Json = boolean | Json[] | { [key: string]: Json } | null | number | string;
export type JsonObject = { [key: string]: Json };

export const isObject = (value: Json | undefined): value is JsonObject =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** The text, or `fallback` when the field is missing or not text. */
export const str = (value: Json | undefined, fallback = ''): string =>
	typeof value === 'string' ? value : fallback;

/** The number, or `fallback` when it is missing, not a number, NaN or infinite. */
export const num = (value: Json | undefined, fallback = 0): number =>
	typeof value === 'number' && Number.isFinite(value) ? value : fallback;

/** The Json read from text, or undefined when it does not parse. */
export function parseJson(text: string): Json | undefined {
	try {
		const parsed: Json = JSON.parse(text);

		return parsed;
	} catch {
		return undefined;
	}
}

// a lone half of a surrogate pair: it cannot be sent as well-formed text, so it becomes the replacement character
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export const wellFormed = (text: string): string => text.replace(LONE_SURROGATE, '�');
