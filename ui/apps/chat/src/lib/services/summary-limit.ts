import { getSummarizer } from './summarizer';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';

/** The most conversation the chosen summary writer can take (tokens); Infinity when the chat model writes. */
export async function summaryInputLimit(): Promise<number> {
	if (settingsStore.config.compactionUseSummaryModel === false) return Infinity;

	try {
		const state = await getSummarizer();

		return state.providers.find((p) => p.id === state.provider)?.inputTokens ?? Infinity;
	} catch {
		return Infinity;
	}
}
