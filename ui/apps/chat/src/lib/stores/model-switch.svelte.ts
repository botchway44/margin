/**
 * How the last change of the chat model ended, and whether a reply is being written. The store is the only source (GET /api/models): Home's notice, the confirm
 * before a switch and the model's page read this one object. It never decides anything itself.
 */
import { ackModelSwitch, getModelSwitch } from '#lib/services/model-switch.service.ts';
import type { ModelSwitchData } from '#lib/utils/model-switch.ts';

class ModelSwitchStore {
	data = $state<ModelSwitchData | null>(null);

	async refresh(): Promise<void> {
		try {
			this.data = await getModelSwitch();
		} catch {
			/* the notice is only a comfort: when the store cannot be reached the page shows its own error elsewhere */
		}
	}

	/** The person closed the notice: the store remembers it, so it does not come back after a reload. */
	async acknowledge(): Promise<void> {
		const held = this.data;

		if (held?.switch) this.data = { ...held, switch: { ...held.switch, seen: true } };

		try {
			await ackModelSwitch();
		} catch {
			/* it stays closed on this page; the store will offer it once more after a reload */
		}
	}
}

export const modelSwitch = new ModelSwitchStore();
