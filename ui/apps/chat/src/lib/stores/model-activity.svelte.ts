/**
 * What the chat model is doing right now, sampled once a second from llama-server's /slots: tokens written per
 * second (from each slot's decoded-token count) and how much of its context the current prompt fills. Sampling runs
 * only while something on screen is watching (watch() returns the function that stops watching).
 */
interface Slot {
	id_task?: number;
	is_processing?: boolean;
	n_ctx?: number;
	n_prompt_tokens?: number;
	next_token?: { n_decoded?: number }[];
}

export interface ActivityPoint {
	time: number;
	value: number;
}

const WINDOW_SECONDS = 120;

class ModelActivity {
	busy = $state(false);
	/** 0..1: how full the context is for the last prompt */
	context = $state(0);
	points = $state<ActivityPoint[]>([]);
	reachable = $state(true);
	value = $state(0);

	private last = new Map<number, { task: number; decoded: number }>();
	private lastTime = 0;
	private timer: ReturnType<typeof setInterval> | undefined;
	private watchers = 0;

	watch(): () => void {
		this.watchers += 1;

		if (this.watchers === 1) {
			void this.sample();
			this.timer = setInterval(() => void this.sample(), 1000);
		}

		return () => {
			this.watchers -= 1;

			if (this.watchers === 0) clearInterval(this.timer);
		};
	}

	private async sample(): Promise<void> {
		let slots: Slot[];

		try {
			const response = await fetch('/slots', { signal: AbortSignal.timeout(900) });

			if (!response.ok) throw new Error(String(response.status));

			slots = await response.json();
			this.reachable = true;
		} catch {
			this.reachable = false;

			return;
		}

		const now = Date.now() / 1000;
		const elapsed = this.lastTime ? Math.max(0.2, now - this.lastTime) : 1;

		let written = 0;
		let context = 0;

		slots.forEach((slot, i) => {
			const decoded = slot.next_token?.[0]?.n_decoded ?? 0;
			const task = slot.id_task ?? -1;
			const before = this.last.get(i);

			if (before && slot.is_processing) written += before.task === task ? Math.max(0, decoded - before.decoded) : decoded;

			this.last.set(i, { decoded, task });

			if (slot.n_ctx) context = Math.max(context, (slot.n_prompt_tokens ?? 0) / slot.n_ctx);
		});

		this.lastTime = now;
		this.busy = slots.some((s) => s.is_processing);
		this.value = Math.round((written / elapsed) * 10) / 10;
		this.context = context;
		this.points = [...this.points.filter((p) => p.time > now - WINDOW_SECONDS), { time: now, value: this.value }];
	}
}

export const modelActivity = new ModelActivity();
