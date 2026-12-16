/**
 * What may never be on the board. Excalidraw draws an `iframe` element (made by its AI "generate code" tool) as `<iframe srcdoc=... sandbox="allow-scripts ...">` from the HTML in its
 * `customData.generationData`, and an `embeddable` element as a frame on an outside address. Neither is something a person draws here: the embed and AI features are off. But a board FILE
 * (the model can write into the chat's folder), a dropped file or a pasted clipboard can carry them, so every way elements get in goes through `isForbidden` first:
 * the restore (board-mount.ts), every change, the paste, and the drop (blocked).
 */
export const FORBIDDEN_TYPES: readonly string[] = ['embeddable', 'iframe'];

export const isForbidden = (element: { type: string }): boolean => FORBIDDEN_TYPES.includes(element.type);

/** The same list without the elements the board refuses; the very same array comes back when there were none (so a caller can tell nothing changed). */
export function withoutForbidden<T extends { type: string }>(elements: readonly T[]): readonly T[] {
	return elements.some(isForbidden) ? elements.filter((e) => !isForbidden(e)) : elements;
}
