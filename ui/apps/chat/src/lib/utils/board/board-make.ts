import { BOARD_LIMITS } from './board-file.ts';
import type { JsonObject } from './json.ts';
import { wellFormed } from './json.ts';
import { cpSlice } from '#lib/utils/pins-block.ts';

/** The kinds a model can add, and the Excalidraw type each is stored as. */
export const ADD_KINDS: Record<string, string> = {
	arrow: 'arrow',
	box: 'rectangle',
	diamond: 'diamond',
	ellipse: 'ellipse',
	line: 'line',
	text: 'text'
};

export const SIZE = { box: { h: 80, w: 160 }, gap: 40 };

/** Words the model sent as a label: no lone surrogates, cut to the label limit (never in the middle of a character). Line breaks stay: a label may have two lines. */
export const cleanLabel = (raw: string): string =>
	cpSlice(wellFormed(raw).replace(/\r\n?/g, '\n').trim(), BOARD_LIMITS.MAX_LABEL);

/** A whole element with every field Excalidraw wants, marked as the model's (thin dashed outline until the person touches it). `n` makes the seeds repeatable. */
export function baseElement(
	id: string,
	type: string,
	box: { h: number; w: number; x: number; y: number },
	now: number,
	n: number
): JsonObject {
	return {
		angle: 0,
		backgroundColor: 'transparent',
		boundElements: [],
		customData: { by: 'model' },
		fillStyle: 'solid',
		frameId: null,
		groupIds: [],
		height: box.h,
		id,
		isDeleted: false,
		link: null,
		locked: false,
		opacity: 100,
		roughness: 1,
		roundness: null,
		seed: (n * 7919 + 13) % 2_000_000_000,
		strokeColor: '#1e1e1e',
		strokeStyle: 'dashed',
		strokeWidth: 1,
		type,
		updated: now,
		version: 1,
		versionNonce: (n * 104_729 + 7) % 2_000_000_000,
		width: box.w,
		x: box.x,
		y: box.y
	};
}

const LINE_HEIGHT = 25;

/** The size words take at the default font (a rough fit: Excalidraw measures them again when it draws). */
export function textSize(text: string): { h: number; w: number } {
	const lines = text.split('\n');

	return {
		h: lines.length * LINE_HEIGHT,
		w: Math.max(20, ...lines.map((l) => [...l].length * 11))
	};
}

/** A text element: free on the board, or the label inside `container` (centered in it). */
export function textElement(
	id: string,
	text: string,
	where: { x: number; y: number },
	container: JsonObject | null,
	now: number,
	n: number
): JsonObject {
	const size = textSize(text);
	const inside = container !== null;

	return {
		...baseElement(id, 'text', { ...size, x: where.x, y: where.y }, now, n),
		autoResize: true,
		containerId: inside && typeof container.id === 'string' ? container.id : null,
		fontFamily: 5,
		fontSize: 20,
		lineHeight: 1.25,
		originalText: text,
		strokeStyle: 'solid',
		text,
		textAlign: inside ? 'center' : 'left',
		verticalAlign: inside ? 'middle' : 'top'
	};
}

/** Where a label sits so it is centered in a container at (x, y) of width w and height h. */
export function centeredIn(container: JsonObject, text: string): { x: number; y: number } {
	const size = textSize(text);
	const x = typeof container.x === 'number' ? container.x : 0;
	const y = typeof container.y === 'number' ? container.y : 0;
	const w = typeof container.width === 'number' ? container.width : 0;
	const h = typeof container.height === 'number' ? container.height : 0;

	return { x: x + (w - size.w) / 2, y: y + (h - size.h) / 2 };
}
