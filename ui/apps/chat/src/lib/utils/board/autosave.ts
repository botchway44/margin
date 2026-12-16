/**
 * The board's autosave (docs/plans/chat-whiteboard.md section 5): a change starts a timer, the next change restarts it, and when it runs out the scene is saved once.
 * `flush` saves at once when something is waiting (the tab closes, the chat changes, the window quits). Saves never overlap: a change that arrives while one is
 * on its way is saved right after it. Plain timers and one `save` function, so the rules are tested alone (tests/unit/board-autosave.test.ts).
 */
export interface Autosave {
	/** something changed: save after the quiet time */
	touch(): void;
	/** save now if something is waiting (and wait for a save that is on its way) */
	flush(leaving?: boolean): Promise<void>;
	/** nothing is waiting and nothing is on its way */
	readonly idle: boolean;
	/** stop for good: nothing more is saved */
	stop(): void;
}

export interface AutosaveOptions {
	delayMs: number;
	/** saves the scene as it is NOW; `leaving` is true when the page is closing */
	save: (leaving: boolean) => Promise<void>;
	/** called with the failure when a save fails; the change stays waiting and the next touch or flush tries again */
	onError?: (error: Error) => void;
	setTimer?: (run: () => void, ms: number) => number;
	clearTimer?: (id: number) => void;
}

export function createAutosave(options: AutosaveOptions): Autosave {
	const setTimer = options.setTimer ?? ((run, ms) => window.setTimeout(run, ms));
	const clearTimer = options.clearTimer ?? ((id) => window.clearTimeout(id));

	let timer: number | null = null;
	let dirty = false;
	let running: Promise<void> | null = null;
	let stopped = false;

	function stopTimer() {
		if (timer !== null) clearTimer(timer);

		timer = null;
	}

	function run(leaving: boolean): Promise<void> {
		if (running) return running.then(() => (dirty && !stopped ? run(leaving) : undefined));

		if (!dirty || stopped) return Promise.resolve();

		stopTimer();
		dirty = false;
		running = options
			.save(leaving)
			.catch((error: Error) => {
				dirty = true; // not saved: it is still waiting
				options.onError?.(error);
			})
			.finally(() => {
				running = null;
			});

		return running;
	}

	return {
		flush: (leaving = false) => run(leaving),
		get idle() {
			return !dirty && running === null && timer === null;
		},
		stop() {
			stopped = true;
			stopTimer();
		},
		touch() {
			if (stopped) return;

			dirty = true;
			stopTimer();
			timer = setTimer(() => {
				timer = null;
				void run(false);
			}, options.delayMs);
		}
	};
}
