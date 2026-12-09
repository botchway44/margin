import { readFileSync } from 'node:fs';
import { SETTING_CONFIG_DEFAULT } from '#lib/constants/index.ts';
import { ColorLevel } from '#lib/enums/index.ts';
import { compactedWhen } from '#lib/utils/compacted-when.ts';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../../src/lib/${path}`, import.meta.url), 'utf8');

describe('the Context tab: no amber, one setting', () => {
	it('has no amber level: the gauge dial is OK, will compact (dashed ring), trimming (red, filled centre) or neutral', () => {
		expect(Object.values(ColorLevel).sort()).toEqual(['compacting', 'critical', 'neutral', 'ok']);

		for (const file of ['components/app/chat/ChatForm/ChatFormContextGauge/context-gauge.ts', 'components/app/chat/ChatForm/ChatFormContextGauge/ContextGaugeDial.svelte', 'components/app/context/ContextView.svelte', 'components/app/context/ContextRow.svelte', 'components/app/context/ContextBar.svelte', 'components/app/context/context-parts.ts', 'utils/context-breakdown.ts']) {
			expect(read(file), file).not.toMatch(/warning|amber/i);
		}
	});

	it('keeps the auto-compact point in the settings (default 70, on), the same keys the picker writes', () => {
		expect(SETTING_CONFIG_DEFAULT.compactionAuto).toBe(true);
		expect(SETTING_CONFIG_DEFAULT.compactionAutoAt).toBe('70');
	});

	it('has no second copy of the threshold: nothing reads COMPACTION.AUTO_THRESHOLD except as the default', () => {
		for (const file of ['stores/chat/index.svelte.ts', 'utils/midrun-compaction.ts']) {
			expect(read(file).match(/COMPACTION\.AUTO_THRESHOLD/g)?.length ?? 0, file).toBeLessThanOrEqual(1);
		}

		expect(read('stores/chat/index.svelte.ts')).not.toContain('COMPACTION.AUTO_THRESHOLD');
	});

	it('counts nothing while a reply streams: the view checks the busy flag before it reads the messages', () => {
		const view = read('components/app/context/ContextView.svelte');
		const effect = view.slice(view.indexOf('// Count when the tab opens'));

		expect(effect.indexOf('chatStore.isLoading || chatStore.isStreaming()')).toBeGreaterThan(-1);
		expect(effect.indexOf('chatStore.isStreaming()')).toBeLessThan(effect.indexOf('activeMessages'));
		expect(read('stores/context-panel.svelte.ts')).toMatch(/if \(chatStore\.isLoading \|\| chatStore\.isStreaming\(\)\) return;/);
	});
});

describe('compactedWhen', () => {
	const now = new Date(2026, 11, 9, 15, 0).getTime();

	it('says Today with the time, a weekday inside the last week, and the date before that', () => {
		expect(compactedWhen(new Date(2026, 11, 9, 9, 5).getTime(), now, 'en-US')).toMatch(/^Today 0?9:05/);
		expect(compactedWhen(new Date(2026, 11, 7, 14, 2).getTime(), now, 'en-US')).toMatch(/^Mon 0?2:02/);
		expect(compactedWhen(new Date(2026, 10, 29, 14, 2).getTime(), now, 'en-US')).toBe('Nov 29');
	});
});
