import { BOARD_LIMITS, isDeleted } from './board-file.ts';
import { isObject, type JsonObject, num, str } from './json.ts';

/** The board while a call works on it: the whole list (deleted elements too, as Excalidraw keeps them), the ids in use and the clock. Private to one call. */
export class Working {
	counter = 0;
	list: JsonObject[];
	next: { x: number; y: number };
	readonly now: number;
	readonly used: Set<string>;

	/** the board holds as many drawn things as it may (deleted elements do not count: Excalidraw keeps them only for undo) */
	get full(): boolean {
		return this.liveCount >= BOARD_LIMITS.MAX_ELEMENTS;
	}

	get liveCount(): number {
		return this.list.filter((e) => !isDeleted(e)).length;
	}

	/** how many more elements can be added */
	get room(): number {
		return BOARD_LIMITS.MAX_ELEMENTS - this.liveCount;
	}

	add(element: JsonObject): void {
		this.list.push(element);
		this.used.add(str(element.id));
	}

	constructor(elements: readonly JsonObject[], now: number) {
		this.list = elements.map((e) => ({ ...e }));
		this.now = now;
		this.used = new Set(elements.map((e) => str(e.id)).filter((id) => id !== ''));
		this.next = this.freeSpot();
	}

	/** An empty spot below everything that is drawn, where the next thing added without a place goes; it moves right as things are put there. */
	freeSpot(): { x: number; y: number } {
		const live = this.list.filter((e) => !isDeleted(e));

		if (live.length === 0) return { x: 0, y: 0 };

		const left = Math.min(...live.map((e) => num(e.x)));
		const bottom = Math.max(...live.map((e) => num(e.y) + Math.abs(num(e.height))));

		return { x: left, y: bottom + 40 };
	}

	/** A short id nobody uses on this board yet. */
	fresh(): string {
		for (;;) {
			const id = `m${++this.counter}`;

			if (!this.used.has(id)) return id;
		}
	}

	/** The live text inside a container, if it has one. */
	label(containerId: string): JsonObject | undefined {
		return this.list.find(
			(e) => str(e.type) === 'text' && str(e.containerId) === containerId && !isDeleted(e)
		);
	}

	live(id: string): JsonObject | undefined {
		return this.list.find((e) => str(e.id) === id && !isDeleted(e));
	}

	/** Change fields of one element; the version moves on so the drawing knows it changed. */
	patch(id: string, fields: JsonObject): JsonObject | undefined {
		const index = this.list.findIndex((e) => str(e.id) === id);

		if (index < 0) return undefined;

		const old = this.list[index];
		const version = num(old.version, 1) + 1;
		const changed = {
			...old,
			...fields,
			updated: this.now,
			version,
			versionNonce: (version * 104_729 + 7) % 2_000_000_000
		};

		this.list[index] = changed;

		return changed;
	}

	/** The list to save: when it is over the cap only because of deleted elements, those go (the person loses undo of old deletions, never a drawn thing). */
	saved(): JsonObject[] {
		return this.list.length > BOARD_LIMITS.MAX_ELEMENTS
			? this.list.filter((e) => !isDeleted(e))
			: this.list;
	}
}

export const centerOf = (e: JsonObject): { x: number; y: number } => ({
	x: num(e.x) + num(e.width) / 2,
	y: num(e.y) + num(e.height) / 2
});

/** Where a line from the middle of `shape` toward (tx, ty) leaves the shape's box. */
export function edgePoint(shape: JsonObject, tx: number, ty: number): { x: number; y: number } {
	const c = centerOf(shape);
	const dx = tx - c.x;
	const dy = ty - c.y;
	const hw = Math.abs(num(shape.width)) / 2;
	const hh = Math.abs(num(shape.height)) / 2;

	if (dx === 0 && dy === 0) return c;

	const scale = Math.min(
		dx === 0 ? Infinity : hw / Math.abs(dx),
		dy === 0 ? Infinity : hh / Math.abs(dy),
		1
	);

	return { x: c.x + dx * scale, y: c.y + dy * scale };
}

/** An arrow's `boundElements` entry list with `arrowId` added once. */
export function withBound(shape: JsonObject, arrowId: string): JsonObject[] {
	const have = Array.isArray(shape.boundElements) ? shape.boundElements.filter(isObject) : [];

	return have.some((b) => str(b.id) === arrowId) ? have : [...have, { id: arrowId, type: 'arrow' }];
}
