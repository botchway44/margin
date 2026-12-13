/**
 * The one shared answer to "is there a chat model Margin can use?", polled while a screen that shows the notice is open (Home, New chat, a chat).
 * Screens call `start()` when they appear and `stop()` when they go; the polling runs once however many are open.
 */
import { getModelsState, type ChooserReason, type ModelsState, setupReason } from '#lib/services/models-state.service.ts';

const POLL_MS = 5_000;

class ModelsStateStore {
	current = $state<ModelsState | null>(null);
	private users = 0;
	private timer: ReturnType<typeof setTimeout> | undefined;

	/** The reason to ask for a model now, or null while all is well (or unknown). */
	get reason(): ChooserReason | null {
		return setupReason(this.current);
	}

	async refresh(): Promise<void> {
		const next = await getModelsState();

		// a store that cannot be reached keeps what is held: the notice does not flicker with a missed look
		if (next) this.current = next;
	}

	private async tick(): Promise<void> {
		await this.refresh();

		if (this.users > 0) this.timer = setTimeout(() => void this.tick(), POLL_MS);
	}

	start(): void {
		this.users++;

		if (this.users === 1) void this.tick();
	}

	stop(): void {
		this.users = Math.max(0, this.users - 1);

		if (this.users === 0) {
			clearTimeout(this.timer);
			this.timer = undefined;
		}
	}
}

export const modelsStateStore = new ModelsStateStore();
