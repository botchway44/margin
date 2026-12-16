/** Small helpers of the drawing's lazy chunk (the file that mounts it imports them), kept apart so that file stays short. */
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState } from '@excalidraw/excalidraw/types';

/** A list of things that can be elements: every entry is an object with a text `type` and `id` (restoreElements fills in the rest). */
export function isElementList(value: object): value is ExcalidrawElement[] {
	return (
		Array.isArray(value) &&
		value.every(
			(e) =>
				typeof e === 'object' &&
				e !== null &&
				typeof e.type === 'string' &&
				typeof e.id === 'string'
		)
	);
}

/** The fonts are in `<app>/board-assets/fonts/` (scripts/copy-board-assets.mjs copies them at build time). */
export const assetPath = () => new URL('./board-assets/', document.baseURI).href;

/** Nothing is selected or half drawn and no menu or dialog is open: Escape has nothing left to do inside the board. */
export function isIdle(state: AppState): boolean {
	return (
		state.activeTool.type === 'selection' &&
		Object.keys(state.selectedElementIds).length === 0 &&
		state.editingTextElement === null &&
		state.newElement === null &&
		state.multiElement === null &&
		state.openMenu === null &&
		state.openDialog === null &&
		state.openPopup === null &&
		state.openSidebar === null
	);
}
