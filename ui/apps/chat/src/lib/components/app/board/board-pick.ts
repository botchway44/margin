/**
 * The selection of the open board (docs/plans/board-ask.md): which shapes are selected and where they are on screen. Part of the drawing's lazy chunk.
 * Read from Excalidraw's own state, so a click, a Shift-click, a box drag and Cmd+A all count. A label is part of its shape; a deleted element is not a shape.
 */
import { getCommonBounds, sceneCoordsToViewportCoords } from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState } from '@excalidraw/excalidraw/types';

export interface BoardSelection {
	/** the ids of the selected shapes (a label counts as the shape that holds it), in drawing order */
	ids: string[];
	/** a text is being typed: nothing can be asked about now */
	editing: boolean;
}

export interface ScreenRect {
	bottom: number;
	left: number;
	right: number;
	top: number;
}

export function selectionOf(
	state: AppState,
	elements: readonly ExcalidrawElement[]
): BoardSelection {
	const editing = state.editingTextElement !== null;
	const asked = Object.keys(state.selectedElementIds).filter((id) => state.selectedElementIds[id]);

	if (asked.length === 0) return { editing, ids: [] };

	const live = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
	const picked = new Set<string>();

	for (const id of asked) {
		const element = live.get(id);

		if (!element) continue;

		picked.add(
			element.type === 'text' && element.containerId && live.has(element.containerId)
				? element.containerId
				: id
		);
	}

	return { editing, ids: elements.filter((e) => picked.has(e.id)).map((e) => e.id) };
}

/** The box round these shapes (and their labels) on screen, in viewport pixels; null when none of them is there. */
export function screenRect(
	state: AppState,
	elements: readonly ExcalidrawElement[],
	ids: readonly string[]
): ScreenRect | null {
	const wanted = new Set(ids);
	const chosen = elements.filter(
		(e) =>
			!e.isDeleted &&
			(wanted.has(e.id) ||
				(e.type === 'text' && e.containerId !== null && wanted.has(e.containerId)))
	);

	if (chosen.length === 0) return null;

	const [minX, minY, maxX, maxY] = getCommonBounds(chosen);
	const from = sceneCoordsToViewportCoords({ sceneX: minX, sceneY: minY }, state);
	const to = sceneCoordsToViewportCoords({ sceneX: maxX, sceneY: maxY }, state);

	return { bottom: to.y, left: from.x, right: to.x, top: from.y };
}
