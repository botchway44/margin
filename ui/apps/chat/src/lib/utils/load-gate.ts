/**
 * The state machine behind every loading screen: loading -> ready | empty | error, and never "empty" (or content) from a screen
 * that has not been answered yet. On top of `loadState` (what the answer means) it adds the TIME:
 *  - a skeleton that was shown stays at least SKELETON_MIN_MS, so a fast local store does not make it flash for one frame;
 *  - a screen that already holds data never shows a skeleton (it shows the data and refreshes quietly);
 *  - after LOAD_TIMEOUT_MS without an answer it gives up into the error (the screen offers Retry and a way back).
 * It is plain TypeScript with the clock injected, so it is unit-tested with fake timers. `createLoadGate` wraps it as a rune.
 */
import { type LoadState, loadState } from '#lib/utils/load-state.ts';
import { LOAD_TIMEOUT_MS } from '#lib/utils/store-timeout.ts';

export const SKELETON_MIN_MS = 150;

export interface GateInput {
	/** the first answer has come (even an empty one) */
	loaded: boolean;
	/** the last ask failed */
	failed: boolean;
	/** how many items the screen holds now (a single panel passes 1 once it has its data) */
	count: number;
}

interface Options {
	/** what the screen knows when it is created: data already held means no skeleton at all */
	first: GateInput;
	onView: (view: LoadState) => void;
	minMs?: number;
	timeoutMs?: number;
}

export class LoadGateMachine {
	view: LoadState;
	private deferred: ReturnType<typeof setTimeout> | undefined;
	private latest: GateInput;
	private readonly minMs: number;
	private readonly onView: (view: LoadState) => void;
	private retry = false;
	private shownAt: number | null = null;
	private timedOut = false;
	private timeout: ReturnType<typeof setTimeout> | undefined;
	private readonly timeoutMs: number;

	constructor({ first, minMs = SKELETON_MIN_MS, onView, timeoutMs = LOAD_TIMEOUT_MS }: Options) {
		this.latest = first;
		this.minMs = minMs;
		this.onView = onView;
		this.timeoutMs = timeoutMs;
		this.view = this.target();

		if (this.view === 'loading') this.startWaiting();
	}

	dispose(): void {
		clearTimeout(this.timeout);
		this.cancelDeferred();
	}

	/** Retry started (true) or ended (false): the skeleton shows again until it ends, and the 15 s starts over. */
	retrying(on: boolean): void {
		this.retry = on;

		if (on) {
			this.timedOut = false;
			this.shownAt = null;
			this.cancelDeferred();
		}

		this.settle();
	}

	/** The screen's facts changed. */
	update(input: GateInput): void {
		this.latest = input;
		this.settle();
	}

	private cancelDeferred(): void {
		clearTimeout(this.deferred);
		this.deferred = undefined;
	}

	private emit(view: LoadState): void {
		if (view === this.view) return;

		this.view = view;
		this.onView(view);
	}

	private settle(): void {
		const target = this.target();

		if (target === 'loading') {
			this.cancelDeferred();
			this.emit('loading');
			this.startWaiting();

			return;
		}

		clearTimeout(this.timeout);
		this.timeout = undefined;

		// leaving a skeleton that has not been up long enough: wait out the rest of the minimum (an error from the 15 s is never held back)
		const wait = this.view === 'loading' && this.shownAt !== null && !this.timedOut ? this.shownAt + this.minMs - Date.now() : 0;

		if (wait > 0) {
			this.cancelDeferred();
			this.deferred = setTimeout(() => {
				this.deferred = undefined;
				this.shownAt = null;
				this.emit(this.target());
			}, wait);

			return;
		}

		this.cancelDeferred();
		this.shownAt = null;
		this.timedOut = false;
		this.emit(target);
	}

	private startWaiting(): void {
		this.shownAt ??= Date.now();

		if (this.timeout === undefined) {
			this.timeout = setTimeout(() => {
				this.timeout = undefined;
				this.timedOut = true;
				this.settle();
			}, this.timeoutMs);
		}
	}

	/** What the facts say right now, before the minimum display is applied. */
	private target(): LoadState {
		const raw = loadState(this.latest);

		if (raw === 'ready') return raw;

		if (this.retry) return 'loading';

		if (raw === 'loading' && this.timedOut) return 'error';

		return raw;
	}
}
