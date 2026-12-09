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
		const store = read('stores/context-panel.svelte.ts');

		expect(store).toMatch(/busy: chatStore\.isLoading \|\| chatStore\.isStreaming\(\)/);
		expect(store.indexOf('if (plan.clear)')).toBeLessThan(store.indexOf('if (!plan.run'));
		expect(store.indexOf('if (!plan.run')).toBeLessThan(store.indexOf('await ensureLearningMemory'));
	});
});

describe('the Context tab: which chat, which setting', () => {
	it('takes the chat from the route, not from the store\'s active conversation (it stays set after leaving a chat)', () => {
		const view = read('components/app/context/ContextView.svelte');

		expect(view).toMatch(/const convId = \$derived\(page\.params\.id \?\? null\)/);
		expect(view).not.toMatch(/const convId = \$derived\(conversationsStore\.activeConversation/);
	});

	it('reads the auto-compact setting only through utils/compaction-setting.ts (the request trim too)', () => {
		for (const file of ['services/chat.service.ts', 'stores/chat/index.svelte.ts', 'stores/agentic/index.svelte.ts']) {
			expect(read(file), file).not.toMatch(/config\.compactionAuto\b/);
		}
	});

	it('the picker writes through writeAutoCompact (never the second key after a failed first)', () => {
		expect(read('components/app/context/AutoCompactPicker.svelte')).toContain('writeAutoCompact(');
	});

	it('the picker\'s targets are 44px tall at every width (touch tablets too)', () => {
		const picker = read('components/app/context/AutoCompactPicker.svelte');

		expect(picker).toContain('min-h-11');
		expect(picker).not.toMatch(/md:min-h-\d/);
	});

	it('says plainly what Off does, and closes the phone drawer on Compact now', () => {
		const view = read('components/app/context/ContextView.svelte');

		expect(view).toContain('data-testid="context-auto-off"');
		expect(view).toMatch(/if \(inDrawer\) gaugePopupClose\(\)/);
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

describe('the Context tab: memory rows and compaction facts (C3, C4)', () => {
	it('the Memory row opens its own screen (a button), the other rows stay plain', () => {
		const row = read('components/app/context/ContextRow.svelte');
		const view = read('components/app/context/ContextView.svelte');

		expect(row).toContain('onopen');
		expect(view).toMatch(/onopen=\{[^}]*memory/);
		expect(view).not.toMatch(/<details|<summary|Accordion|Collapsible/);
	});

	it('has ONE Pins row: the prompt row named Pins ("N of 30" from the store) folds open in place (C-205) and "Open all pins" goes to the chat\'s Memory page', () => {
		const view = read('components/app/context/ContextView.svelte');
		const pins = read('components/app/context/ContextPins.svelte');

		expect(pins.match(/testid="context-pins"/g)?.length).toBe(1);
		expect(view).toContain('memoryLinks.chat(');
		expect(view).not.toContain("navigate('/memory')");
		expect(view).toContain('onopenall={openPins}');
		expect(view).not.toMatch(/key === 'pinned' \? openPins/);
		expect(view).not.toContain('PINS_ROW_SLOT');
	});

	it('the counts of the new rows are made in the store (when the tab opens or after a reply), never in a component', () => {
		const store = read('stores/context-panel.svelte.ts');

		expect(store).toContain('memoryScopes(');
		expect(store).toContain('selectNextToDrop(');
		expect(read('components/app/context/ContextMemoryScreen.svelte')).not.toMatch(/tokenCounter/);
	});

	it('compaction records its before and after beside `kept`, in the two places it stamps the size', () => {
		const store = read('stores/chat/index.svelte.ts');

		expect(store).toContain('beforeRecord(');
		expect(store.match(/afterRecord\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
	});
});
