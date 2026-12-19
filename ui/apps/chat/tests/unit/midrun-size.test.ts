// C-440: the run's messages already hold the notes (the request is built once, with them), so the size the mid-run compaction measures is the messages
// plus the tool definitions' own weight (measured from the tools the run offers, not a fixed 1,500 since C-480) and nothing else. This runs the real agentic flow at the exact window where the limit falls
// on that sum, and one token short of it: the summary is written in the second case only. Counting the notes a second time (about 600 tokens in this
// fixture) would write it in the first case too.
import { inScenario } from './request-golden/record';
import { SCENARIOS } from './request-golden/scenarios';
import { autoCompactFraction, estimateRequestTokens } from '@margin/agent-core';
import { describe, expect, it, vi } from 'vitest';

/** The long chat with tools on, in a window of `window` tokens: what the run measured, and how many summaries it wrote. */
async function run(
	window: number
): Promise<{ measured: number; summaries: number; fraction: number; toolTokens: number }> {
	const base = SCENARIOS.find((s) => s.name === 'over-window-midrun');

	if (!base) throw new Error('over-window-midrun scenario missing');

	return inScenario(
		{ ...base, contextSize: window },
		async ({ agenticStore, chatStore, policy, sliced, store }) => {
			const { settingsStore } = await import('#lib/stores/settings/index.svelte.ts');
			const prepare = vi.spyOn(agenticStore['midRun'], 'prepare');
			const result = await agenticStore.runAgenticFlow({
				callbacks: {},
				conversationId: base.conv,
				messages: sliced,
				options: chatStore.getApiOptions(),
				toolPolicy: policy
			});

			expect(result.handled).toBe(true);

			const first = prepare.mock.calls[0][1];

			return {
				fraction: autoCompactFraction(settingsStore.config) ?? 0,
				measured: estimateRequestTokens(first),
				summaries: store.summaries.length,
				// what the run measured the tool definitions at (prepare's fourth argument)
				toolTokens: prepare.mock.calls[0][3] ?? 0
			};
		}
	);
}

describe('mid-run compaction fires at the right size (C-440)', () => {
	it('does not fire when messages + the measured tool weight fit the limit exactly, and fires one token over', async () => {
		const { fraction, measured, toolTokens } = await run(1_000_000);
		// the overhead is what the tools really weigh (recomputed from them), so the exact-fit window is found from that sum
		const size = measured + toolTokens;

		expect(toolTokens).toBeGreaterThan(0);
		const limitOf = (window: number) => Math.floor(window * fraction);

		let fits = Math.ceil(size / fraction);

		while (limitOf(fits) < size) fits++;

		let over = fits;

		while (limitOf(over) >= size) over--;

		expect(limitOf(fits)).toBeGreaterThanOrEqual(size);
		expect(limitOf(fits)).toBeLessThan(size + 3);
		expect(limitOf(over)).toBe(size - 1);

		expect((await run(fits)).summaries).toBe(0);
		expect((await run(over)).summaries).toBe(1);
	});
});
