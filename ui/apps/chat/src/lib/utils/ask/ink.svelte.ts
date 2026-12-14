/**
 * The marks being made on one picture before they are added to the chat (docs/plans/ask-pill.md): the tool in hand, the ink and the line width, the marks with a
 * history for Undo and Redo, and the one mark that is selected. One instance per surface (a picture, a PDF page, a still of the panel); nothing here touches the page.
 * A drag (moving or resizing) shows its result live with `preview` and is one step in the history once it ends (`commitPreview`), so Undo takes back the whole drag.
 */
import { ASK_INK } from '#lib/constants/ask.constants.ts';
import { toast } from 'svelte-sonner';
import { addMark, commit, deleteMark, type History, type Mark, MAX_MARKS, newHistory, redo, undo } from '#lib/utils/annotate/model.ts';

/** a shape that takes a drag */
export type ShapeTool = 'arrow' | 'box' | 'ellipse' | 'line';

/** every tool the pill can hold: Select and Area as before, Pen (Draw), the five shapes (Step is a click) and Text */
export type InkTool = 'area' | 'draw' | 'select' | 'step' | 'text' | ShapeTool;

export type Thick = 1 | 2 | 3;

export const SHAPE_TOOLS: readonly ShapeTool[] = ['line', 'arrow', 'box', 'ellipse'];

export const isShapeTool = (tool: InkTool): tool is ShapeTool => (SHAPE_TOOLS as readonly string[]).includes(tool);

export class AskInk {
	tool = $state<InkTool>('select');
	/** the shape the Shapes button shows and its next click uses (a Step is also a "shape" in the menu) */
	shape = $state<ShapeTool | 'step'>('box');
	colour = $state<string>(ASK_INK.palette[0]);
	thick = $state<Thick>(2);
	selected = $state<string | null>(null);
	/** an Add to chat is in flight: the button is off, so a second press cannot make a second card */
	adding = $state(false);
	#history = $state<History>(newHistory());
	#live = $state<Mark[] | null>(null);

	/** the marks as they are now, or as a drag in progress shows them */
	get marks(): Mark[] {
		return this.#live ?? this.#history.marks;
	}

	get canUndo(): boolean {
		return this.#history.past.length > 0;
	}

	get canRedo(): boolean {
		return this.#history.future.length > 0;
	}

	get has(): boolean {
		return this.#history.marks.length > 0;
	}

	get full(): boolean {
		return this.#history.marks.length >= MAX_MARKS;
	}

	/** a new mark, in the ink and width in hand; it is selected. False when there is no room. */
	add(mark: Mark): boolean {
		if (this.full) return false;

		this.#live = null;
		this.#history = commit(this.#history, addMark(this.#history.marks, { ...mark, colour: this.colour, thick: this.thick }));
		this.selected = mark.id;

		return true;
	}

	/** show a drag's result (a move or a resize) without keeping it yet */
	preview(marks: Mark[]): void {
		this.#live = marks;
	}

	/** the drag ended: its result is one step of the history */
	commitPreview(): void {
		if (!this.#live) return;

		this.#history = commit(this.#history, this.#live);
		this.#live = null;
	}

	cancelPreview(): void {
		this.#live = null;
	}

	/** the selected mark takes the ink in hand, and the width in hand: a colour change on a selected shape changes the shape */
	restyle(patch: { colour?: string; thick?: Thick }): void {
		if (patch.colour) this.colour = patch.colour;

		if (patch.thick) this.thick = patch.thick;

		const id = this.selected;

		if (!id || !this.#history.marks.some((m) => m.id === id)) return;

		this.#history = commit(this.#history, this.#history.marks.map((m) => (m.id === id ? { ...m, ...patch } : m)));
	}

	/** the selected mark goes; with none selected, all of them. Returns what went, for an Undo toast. */
	remove(): number {
		const before = this.#history.marks.length;
		const id = this.selected;

		this.#live = null;
		this.#history = commit(this.#history, id && this.#history.marks.some((m) => m.id === id) ? deleteMark(this.#history.marks, id) : []);
		this.selected = null;

		return before - this.#history.marks.length;
	}

	/** every mark goes but stays in the history, so Undo brings them back (Done, the bin with nothing picked). Returns how many. */
	drop(): number {
		this.selected = null;

		if (!this.has) return 0;

		return this.remove();
	}

	/** Done: marks that were not added are dropped, with a toast that has Undo (`restore` brings them back where the surface needs more than `undo`) */
	dropForDone(restore?: () => void | Promise<void>): void {
		this.#live = null;
		const gone = this.drop();

		if (gone === 0) return;

		toast.info(`${gone} ${gone === 1 ? 'mark' : 'marks'} that ${gone === 1 ? 'was' : 'were'} not added to the chat ${gone === 1 ? 'was' : 'were'} dropped.`, { action: { label: 'Undo', onClick: () => void (restore ? restore() : this.undo()) } });
	}

	/** the marks go for good, and a line says so (a picture or page that is no longer the one they were drawn on: no Undo, it could put them on the wrong one) */
	discard(): number {
		this.#live = null;
		const gone = this.has ? this.marks.length : 0;

		this.reset();

		if (gone > 0) toast.info(`${gone} ${gone === 1 ? 'mark' : 'marks'} that ${gone === 1 ? 'was' : 'were'} not added to the chat ${gone === 1 ? 'was' : 'were'} dropped.`);

		return gone;
	}

	/** the in-flight guard of Add to chat: runs `add` once at a time; a second press while it runs does nothing */
	async guard<T>(add: () => Promise<T>): Promise<T | undefined> {
		if (this.adding) return undefined;

		this.adding = true;

		try {
			return await add();
		} finally {
			this.adding = false;
		}
	}

	undo(): void {
		this.#live = null;
		this.#history = undo(this.#history);

		if (!this.#history.marks.some((m) => m.id === this.selected)) this.selected = null;
	}

	redo(): void {
		this.#live = null;
		this.#history = redo(this.#history);
	}

	/** what was drawn is added to the chat, or the surface changed: nothing is kept (not even for Undo) */
	reset(): void {
		this.#live = null;
		this.#history = newHistory();
		this.selected = null;
	}
}
