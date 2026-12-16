import { createAutosave } from '#lib/utils/board/autosave.ts';
import { describe, expect, it } from 'vitest';

/** timers by hand: nothing waits for real time */
function clock() {
	const timers = new Map<number, () => void>();

	let next = 1;

	return {
		clearTimer: (id: number) => void timers.delete(id),
		fire: () => {
			const [id, run] = [...timers][0] ?? [];

			if (id !== undefined && run) {
				timers.delete(id);
				run();
			}
		},
		pending: () => timers.size,
		setTimer: (run: () => void) => {
			timers.set(next, run);

			return next++;
		}
	};
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('the board autosave', () => {
	it('saves once after the quiet time, however many changes came', async () => {
		const c = clock();
		const saves: boolean[] = [];
		const a = createAutosave({
			...c,
			delayMs: 1000,
			save: async (leaving) => void saves.push(leaving)
		});

		a.touch();
		a.touch();
		a.touch();
		expect(c.pending()).toBe(1); // each change restarted the one timer
		expect(saves).toEqual([]);
		c.fire();
		await tick();
		expect(saves).toEqual([false]);
		expect(a.idle).toBe(true);
	});

	it('flush saves at once when something waits, and does nothing when nothing does', async () => {
		const c = clock();

		let n = 0;

		const a = createAutosave({ ...c, delayMs: 1000, save: async () => void n++ });

		await a.flush();
		expect(n).toBe(0);
		a.touch();
		await a.flush(true);
		expect(n).toBe(1);
		expect(c.pending()).toBe(0);
	});

	it('a change during a save is saved right after it, never at the same time', async () => {
		const c = clock();
		const log: string[] = [];

		let release: () => void = () => undefined;

		const a = createAutosave({
			...c,
			delayMs: 1000,
			save: () => {
				log.push('start');

				return new Promise<void>((r) => {
					release = () => {
						log.push('end');
						r();
					};
				});
			}
		});

		a.touch();
		const first = a.flush();

		a.touch();
		const second = a.flush();

		expect(log).toEqual(['start']);
		release();
		await first;
		await tick();
		release();
		await second;
		expect(log).toEqual(['start', 'end', 'start', 'end']);
	});

	it('a failed save stays waiting, says so, and the next flush tries again', async () => {
		const c = clock();
		const errors: string[] = [];

		let fail = true;
		let saved = 0;

		const a = createAutosave({
			...c,
			delayMs: 1000,
			onError: (e) => void errors.push(e.message),
			save: async () => {
				if (fail) throw new Error('no store');

				saved++;
			}
		});

		a.touch();
		await a.flush();
		expect(errors).toEqual(['no store']);
		expect(a.idle).toBe(false);
		fail = false;
		await a.flush();
		expect(saved).toBe(1);
		expect(a.idle).toBe(true);
	});

	it('after stop nothing is saved', async () => {
		const c = clock();

		let n = 0;

		const a = createAutosave({ ...c, delayMs: 1000, save: async () => void n++ });

		a.touch();
		a.stop();
		await a.flush();
		a.touch();
		expect(c.pending()).toBe(0);
		expect(n).toBe(0);
	});
});
