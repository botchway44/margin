/**
 * JSON text the model server can always read. A JavaScript string may hold half of an emoji (a surrogate with no partner), for example
 * when page text was cut in the middle of one; `JSON.stringify` writes it as `\ud83d`, and the server's parser refuses the whole
 * request ("surrogate U+D800..U+DBFF must be followed by U+DC00..U+DFFF"). Every lone half becomes U+FFFD instead; whole emoji are untouched.
 */
const LONE_HALF = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

export function stripLoneSurrogates(text: string): string {
	return text.replace(LONE_HALF, '�');
}

export function wellFormedJson(value: object): string {
	return JSON.stringify(value, (_key, item: string | number | boolean | object | null) =>
		typeof item === 'string' ? stripLoneSurrogates(item) : item
	);
}
