import { buildBreakdown, contextStatus, formatTokens, percentLabel, type CountedPart } from '#lib/utils/context-breakdown.ts';
import { describe, expect, it } from 'vitest';

const part = (key: CountedPart['key'], tokens: number, exact = true): CountedPart => ({ exact, key, tokens });
const tokensOf = (b: ReturnType<typeof buildBreakdown>, key: string) => b.rows.find((r) => r.key === key)?.tokens;

const fmt = (tokens: number, exact = true) => ({ exact, tokens });

describe('buildBreakdown: the rows add up to the window, and describe the NEXT request', () => {
	it('adds the template\'s own tokens as Formatting; the total is parts + Formatting', () => {
		const b = buildBreakdown({ autoAt: 0.7, formatting: fmt(400), parts: [part('system', 1000), part('messages', 6000)], total: 32000 });

		expect(b.used).toBe(7400);
		expect(tokensOf(b, 'formatting')).toBe(400);
		expect(b.allExact).toBe(true);
	});

	it('does not look at the last reply at all: more parts (a pin added since) simply make a bigger total', () => {
		const before = buildBreakdown({ autoAt: 0.7, formatting: fmt(100), parts: [part('system', 1000), part('messages', 2000)], total: 32000 });
		const after = buildBreakdown({ autoAt: 0.7, formatting: fmt(100), parts: [part('system', 1000), part('pinned', 50), part('messages', 2000)], total: 32000 });

		expect(after.used - before.used).toBe(50);
		expect(after.rows.find((r) => r.key === 'pinned')?.exact).toBe(true);
	});

	it('rows (parts + Formatting + Room for the answer + Free) always add up to the window', () => {
		const b = buildBreakdown({ autoAt: 0.7, formatting: fmt(600), parts: [part('system', 1000), part('memory', 2300), part('tools', 4000), part('messages', 9600)], total: 32000 });

		expect(b.rows.reduce((n, r) => n + r.tokens, 0)).toBe(32000);
	});

	it('has no Formatting row when it was not measured or is zero', () => {
		expect(buildBreakdown({ autoAt: 0.7, formatting: null, parts: [part('system', 1000)], total: 8000 }).rows.some((r) => r.key === 'formatting')).toBe(false);
		expect(buildBreakdown({ autoAt: 0.7, formatting: fmt(0), parts: [part('system', 1000)], total: 8000 }).rows.some((r) => r.key === 'formatting')).toBe(false);
	});

	it('marks only the row that is rough as "about": an estimated Formatting leaves the exact parts exact', () => {
		const b = buildBreakdown({ autoAt: 0.7, formatting: fmt(50, false), parts: [part('system', 100), part('messages', 500)], total: 8000 });

		expect(b.rows.find((r) => r.key === 'formatting')?.exact).toBe(false);
		expect(b.rows.find((r) => r.key === 'system')?.exact).toBe(true);
		expect(b.rows.find((r) => r.key === 'messages')?.exact).toBe(true);
		expect(b.allExact).toBe(false);
	});

	it('marks a row rough when any text in it was only estimated', () => {
		const b = buildBreakdown({ autoAt: 0.7, formatting: null, parts: [part('system', 100), part('tools', 500, false)], total: 8000 });

		expect(b.rows.find((r) => r.key === 'tools')?.exact).toBe(false);
		expect(b.rows.find((r) => r.key === 'system')?.exact).toBe(true);
	});

	it('leaves out parts with no tokens (no stub rows)', () => {
		const b = buildBreakdown({ autoAt: 0.7, formatting: null, parts: [part('system', 100), part('pinned', 0)], total: 8000 });

		expect(b.rows.some((r) => r.key === 'pinned')).toBe(false);
	});

	it('keeps room for the answer above the 85% request limit, and Free is the rest', () => {
		const b = buildBreakdown({ autoAt: 0.7, formatting: null, parts: [part('messages', 8000)], total: 32000 });

		expect(tokensOf(b, 'answer')).toBe(4800);
		expect(tokensOf(b, 'free')).toBe(32000 - 8000 - 4800);
	});

	it('never shows negative room when the prompt is over the limit', () => {
		const b = buildBreakdown({ autoAt: 0.7, formatting: null, parts: [part('messages', 31000)], total: 32000 });

		expect(b.rows.every((r) => r.tokens >= 0)).toBe(true);
		expect(b.rows.reduce((n, r) => n + r.tokens, 0)).toBe(32000);
	});

	it('without a window size there is no bar, only the parts', () => {
		const b = buildBreakdown({ autoAt: 0.7, formatting: null, parts: [part('system', 100)], total: null });

		expect(b.total).toBeNull();
		expect(b.percentUsed).toBeNull();
		expect(b.rows.map((r) => r.key)).toEqual(['system']);
	});

	it('gives the auto-compact point in tokens, or nothing when Off', () => {
		expect(buildBreakdown({ autoAt: 0.7, formatting: null, parts: [part('system', 1)], total: 32000 }).autoAtTokens).toBe(22400);
		expect(buildBreakdown({ autoAt: null, formatting: null, parts: [part('system', 1)], total: 32000 }).autoAtTokens).toBeNull();
	});
});

describe('contextStatus: shape AND words, never amber', () => {
	it('is room left below the auto-compact point', () => {
		expect(contextStatus(40, 0.7)).toMatchObject({ dot: 'running', level: 'ok' });
	});

	it('is a hollow ring, will compact, from the auto-compact point', () => {
		expect(contextStatus(70, 0.7)).toMatchObject({ dot: 'stopped', level: 'compacting' });
		expect(contextStatus(80, 0.8)).toMatchObject({ dot: 'stopped', level: 'compacting' });
	});

	it('is red, old tool results dropped, from the 85% request limit', () => {
		expect(contextStatus(85, 0.7)).toMatchObject({ dot: 'down', level: 'critical' });
		expect(contextStatus(97, 0.8).text).toMatch(/dropped/i);
	});

	it('with auto-compact Off never says it will compact, and is red when nearly full', () => {
		expect(contextStatus(75, null).level).toBe('ok');
		expect(contextStatus(90, null)).toMatchObject({ dot: 'down', level: 'critical' });
		expect(contextStatus(90, null).text).not.toMatch(/dropped/i);
	});

	it('is neutral with no window size', () => {
		expect(contextStatus(null, 0.7).level).toBe('neutral');
	});
});

describe('formatting', () => {
	it('formats tokens short, and percent with <1%', () => {
		expect(formatTokens(842)).toBe('842');
		expect(formatTokens(8400)).toBe('8.4K');
		expect(formatTokens(103100)).toBe('103.1K');
		expect(percentLabel(0)).toBe('0%');
		expect(percentLabel(0.004)).toBe('<1%');
		expect(percentLabel(0.256)).toBe('26%');
	});
});
