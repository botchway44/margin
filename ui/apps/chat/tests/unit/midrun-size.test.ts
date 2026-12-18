// C-440: the run's messages already hold the notes (the request is built once, with them), so the size the mid-run compaction measures is the messages
// plus the tool definitions' overhead (1,500 tokens) and nothing else. This runs the real agentic flow at the exact window where the limit falls
// on that sum, and one token short of it: the summary is written in the second case only. Counting the notes a second time (about 600 tokens in this
// fixture) would write it in the first case too.
import { inScenario } from './request-golden/record';
import { SCENARIOS } from './request-golden/scenarios';
import { autoCompactFraction, estimateRequestTokens } from '@margin/agent-core';
import { describe, expect, it, vi } from 'vitest';

const TOOL_OVERHEAD_TOKENS = 1500;

/** The long chat with tools on, in a window of `window` tokens: what the run measured, and how many summaries it wrote. */
async function run(
	window: number
): Promise<{ measured: number; summaries: number; fraction: number }> {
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
				summaries: store.summaries.length
			};
		}
	);
}

describe('mid-run compaction fires at the right size (C-440)', () => {
	it('does not fire when messages + 1,500 fit the limit exactly, and fires one token over', async () => {
		const { fraction, measured } = await run(1_000_000);
		const size = measured + TOOL_OVERHEAD_TOKENS;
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
