/**
 * Reading llama-server's /slots without keeping the model awake (--sleep-idle-seconds): a /slots request restarts the
 * server's idle timer and wakes a sleeping model, /metrics and /props do neither. So /slots is read only while a request
 * runs, or once after one ran (the counters in /metrics moved). The store does the same (model_slots.py).
 */
export interface Slot {
	id_task?: number;
	is_processing?: boolean;
	n_ctx?: number;
	n_prompt_tokens?: number;
	next_token?: { n_decoded?: number }[];
}

const COUNTERS = /^llamacpp:(?:prompt_tokens_total|tokens_predicted_total|n_decode_total) \S+$/gm;

/** A reader with its own memory of the last counters. It resolves to [] while the model sleeps, and throws when the server does not answer. */
export function createSlotsReader() {
	let seen: string | undefined;
	let slots: Slot[] = [];

	return async (timeoutMs = 4000): Promise<Slot[]> => {
		const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
		const readSlots = async (): Promise<Slot[]> => {
			const response = await get('/slots');

			if (!response.ok) throw new Error(String(response.status));

			const data: unknown = await response.json();

			if (!Array.isArray(data)) throw new Error('no slots');

			return data as Slot[];
		};
		const response = await get('/metrics');
		const metrics = response.ok ? await response.text() : '';
		const processing = /^llamacpp:requests_processing (\S+)$/m.exec(metrics);

		if (!processing) return readSlots(); // no /metrics on this server: as before

		const busy = Number(processing[1]) > 0;
		const now = (metrics.match(COUNTERS) ?? []).join();

		if (!busy) {
			const props = await get('/props');

			if (props.ok && (await props.json()).is_sleeping === true) return [];

			if (now === seen) return slots.map((slot) => ({ ...slot, is_processing: false }));
		}

		slots = await readSlots();
		seen = busy ? undefined : now; // read once more after the request ends, for its final numbers

		return slots;
	};
}
