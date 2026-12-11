/**
 * The Pins row of the Context tab, expanded in place (C-205): the chat's active pins, edit in the panel, remove with an Undo. This is a framework-free
 * controller (the component copies `state` on every change), and every write goes through the same `pins.service.ts` methods the Memory page uses, so
 * the model hears of a change through the one pin-delta path and the count stays the store's own.
 */
import { MEMORY_LIMITS } from '#lib/constants/memory-limits.constants.ts';
import { editPin, removePin, undoPin } from '#lib/services/pins.service.ts';
import { type PinRecord, type PinsPage, type PinsPageCounts, readPinsPage } from '#lib/services/pins-page.service.ts';
import { describeError } from '#lib/services/store-error.ts';

/** how long the Undo offer stays when nothing else is done */
export const UNDO_MS = 10_000;

/** Who made the pin and where it came from, in words, with a shape (filled pin = by hand, outline = noted by the app). Never a colour. */
export function pinLabel(pin: Pick<PinRecord, 'from' | 'kind'>): { shape: 'hand' | 'auto'; words: string } {
	if (pin.kind === 'hand') return { shape: 'hand', words: 'You pinned' };

	const words =
		pin.from === 'you'
			? 'Noted from what you said'
			: pin.from === 'tool'
				? 'Seen in a tool result'
				: pin.from === 'web'
					? 'Seen on a web page'
					: pin.from === 'run'
						? 'Noted from a run'
						: 'Noted from an answer';

	return { shape: 'auto', words };
}

export interface ContextPinsDeps {
	edit: (conv: string, id: string, text: string) => Promise<unknown>;
	read: (conv: string) => Promise<PinsPage>;
	remove: (conv: string, id: string) => Promise<unknown>;
	undo: (conv: string, id: string) => Promise<unknown>;
}

const defaultDeps: ContextPinsDeps = { edit: editPin, read: readPinsPage, remove: removePin, undo: undoPin };

export interface ContextPinsState {
	counts: PinsPageCounts;
	/** the pin being edited here, and the words so far */
	editing: { draft: string; id: string } | null;
	loaded: boolean;
	/** a plain-words reason (the store's own when it refused) */
	message: string;
	pins: PinRecord[];
	/** the pin just removed, kept until the next action or UNDO_MS */
	undo: { id: string } | null;
}

export function createContextPins(conv: string, deps: ContextPinsDeps = defaultDeps) {
	let state: ContextPinsState = {
		counts: { active: 0, max: MEMORY_LIMITS.PINNED_MAX_FACTS, older: 0 },
		editing: null,
		loaded: false,
		message: '',
		pins: [],
		undo: null
	};
	let timer: ReturnType<typeof setTimeout> | null = null;
	let busy = false;

	const listeners = new Set<(next: ContextPinsState) => void>();

	function set(patch: Partial<ContextPinsState>): void {
		state = { ...state, ...patch };
		listeners.forEach((l) => l(state));
	}

	function clearUndo(): void {
		if (timer) clearTimeout(timer);

		timer = null;

		if (state.undo) set({ undo: null });
	}

	async function load(): Promise<void> {
		try {
			const page = await deps.read(conv);

			set({ counts: page.counts, loaded: true, pins: page.pins });
		} catch (error) {
			set({ message: describeError(error) });
		}
	}

	/** one change at a time; on a refusal the store's words are shown and nothing moves */
	async function run(action: () => Promise<unknown>, after: Partial<ContextPinsState>): Promise<boolean> {
		if (busy) return false;

		busy = true;

		try {
			await action();
			await load();
			set({ ...after, message: '' });

			return true;
		} catch (error) {
			set({ message: describeError(error) });

			return false;
		} finally {
			busy = false;
		}
	}

	return {
		cancel: () => set({ editing: null, message: '' }),
		load,
		async remove(id: string): Promise<void> {
			clearUndo();

			if (await run(() => deps.remove(conv, id), { editing: state.editing?.id === id ? null : state.editing, undo: { id } })) {
				timer = setTimeout(clearUndo, UNDO_MS);
			}
		},
		async save(): Promise<void> {
			const edit = state.editing;

			if (!edit) return;

			const text = edit.draft.trim();
			const current = state.pins.find((p) => p.id === edit.id);

			if (text === '') return set({ message: 'A pin needs some words.' });

			if (text.length > MEMORY_LIMITS.PINNED_MAX_FACT_CHARS)
				return set({ message: `A pin can be at most ${MEMORY_LIMITS.PINNED_MAX_FACT_CHARS} characters.` });

			if (current && text === current.text) return set({ editing: null, message: '' });

			clearUndo();
			await run(() => deps.edit(conv, edit.id, text), { editing: null });
		},
		setDraft(draft: string): void {
			if (state.editing) set({ editing: { ...state.editing, draft }, message: '' });
		},
		startEdit(id: string): void {
			const pin = state.pins.find((p) => p.id === id);

			if (!pin) return;

			clearUndo();
			set({ editing: { draft: pin.text, id }, message: '' });
		},
		get state(): ContextPinsState {
			return state;
		},
		subscribe(listener: (next: ContextPinsState) => void): () => void {
			listeners.add(listener);

			return () => listeners.delete(listener);
		},
		async undo(): Promise<void> {
			const target = state.undo;

			if (!target) return;

			clearUndo();
			await run(() => deps.undo(conv, target.id), {});
		}
	};
}
