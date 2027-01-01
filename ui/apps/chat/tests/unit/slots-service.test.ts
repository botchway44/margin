import { createSlotsReader } from '#lib/services/slots.service.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

// A /slots request restarts llama-server's idle timer (and wakes a sleeping model); /metrics and /props do not.
function server(state = { asleep: false, busy: 0, done: 10, metrics: true }) {
	const asked: string[] = [];
	const answer = (body: string, status = 200) => new Response(body, { status });

	vi.stubGlobal('fetch', async (url: string) => {
		asked.push(url);

		if (url === '/metrics')
			return state.metrics
				? answer(
						`llamacpp:tokens_predicted_total ${state.done}\nllamacpp:requests_processing ${state.busy}\n`
					)
				: answer('', 501);

		if (url === '/props') return answer(JSON.stringify({ is_sleeping: state.asleep }));

		return answer(JSON.stringify([{ is_processing: state.busy > 0 }]));
	});

	return { asked, state };
}

const slotCalls = (asked: string[]) => asked.filter((u) => u === '/slots').length;

describe('slots reader', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('asks an idle model for its slots once, then leaves it alone', async () => {
		const { asked } = server();
		const read = createSlotsReader();

		for (let i = 0; i < 5; i++) expect(await read()).toEqual([{ is_processing: false }]);

		expect(slotCalls(asked)).toBe(1);
	});

	it('sees work while it runs and once after it', async () => {
		const { asked, state } = server();
		const read = createSlotsReader();

		await read();
		state.busy = 1;
		expect(await read()).toEqual([{ is_processing: true }]);
		state.busy = 0;
		state.done = 20;
		await read();
		await read();
		expect(slotCalls(asked)).toBe(3);
	});

	it('never asks a sleeping model', async () => {
		const { asked } = server({ asleep: true, busy: 0, done: 10, metrics: true });

		expect(await createSlotsReader()()).toEqual([]);
		expect(slotCalls(asked)).toBe(0);
	});

	it('reads a server without /metrics as before', async () => {
		const { asked } = server({ asleep: false, busy: 0, done: 10, metrics: false });
		const read = createSlotsReader();

		await read();
		await read();
		expect(slotCalls(asked)).toBe(2);
	});
});
