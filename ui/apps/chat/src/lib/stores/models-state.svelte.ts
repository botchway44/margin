/**
 * The one shared answer to "is there a chat model Margin can use?", polled while a screen that shows the notice is open (Home, New chat, a chat).
 * Screens call `start()` when they appear and `stop()` when they go; the polling runs once however many are open.
 */
import { askDesktopGaveUp, getModelsState, type ChooserReason, type ModelsState, setupReason } from '#lib/services/models-state.service.ts';

const POLL_MS = 5_000;

class ModelsStateStore {
	current = $state<ModelsState | null>(null);
	/** the desktop app's word that its watchdog gave up on a model the person wants running; only asked while the store says `down` */
	desktopGaveUp = $state(false);
	private users = 0;
	private generation = 0; // a loop from before a stop() ends when it sees a newer generation: stop() then start() never leaves two loops
	private timer: ReturnType<typeof setTimeout> | undefined;

	/** The reason to ask for a model now, or null while all is well (or unknown). */
	get reason(): ChooserReason | null {
		return setupReason(this.current, this.desktopGaveUp);
	}

	async refresh(): Promise<void> {
		const next = await getModelsState();

		// a store that cannot be reached keeps what is held: the notice does not flicker with a missed look
		if (!next) return;
		this.desktopGaveUp = next.state === 'down' ? await askDesktopGaveUp() : false;
		this.current = next;
	}

	/** Back to nothing known (a test between cases, or the app after a stop). */
	reset(): void {
		this.current = null;
		this.desktopGaveUp = false;
	}

	private async tick(generation: number): Promise<void> {
		await this.refresh();

		if (generation === this.generation && this.users > 0) this.timer = setTimeout(() => void this.tick(generation), POLL_MS);
	}

	start(): void {
		this.users++;

		if (this.users === 1) void this.tick(++this.generation);
	}

	stop(): void {
		this.users = Math.max(0, this.users - 1);

		if (this.users === 0) {
			this.generation++;
			clearTimeout(this.timer);
			this.timer = undefined;
		}
	}
}

export const modelsStateStore = new ModelsStateStore();
