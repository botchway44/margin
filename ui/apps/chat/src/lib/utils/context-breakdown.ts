/**
 * The numbers behind the Context tab: what each part of the next prompt costs, and how they add up to the window.
 * Pure: the counting (services/token-count.ts) is done before, so this is easy to test.
 *
 * The rows always add up to the window: the counted parts, a "Formatting" row (the chat template's own tokens, found by
 * subtraction from the real prompt size the model reported for the last reply), "Room for the answer" (what is kept above the
 * request limit) and "Free space". When the parts are rough and overshoot the real size, they are scaled down into it.
 */
import { COMPACTION } from '#lib/constants/compaction.constants.ts';
import type { DotState } from '#lib/components/app/misc/StatusDot.svelte';

export type PartKey = 'system' | 'memory' | 'folder' | 'accounts' | 'pinned' | 'tools' | 'summary' | 'messages';
export type RowKey = PartKey | 'formatting' | 'answer' | 'free';

/** The parts, in the order the prompt has them. */
export const PART_ORDER: readonly PartKey[] = ['system', 'memory', 'folder', 'accounts', 'pinned', 'tools', 'summary', 'messages'];

export interface CountedPart {
	exact: boolean;
	key: PartKey;
	tokens: number;
}

export interface BreakdownRow {
	/** False when the number is an estimate (shown as "about"). */
	exact: boolean;
	key: RowKey;
	/** Share of the window, 0 to 1 (null without a window size). */
	share: number | null;
	tokens: number;
}

export interface Breakdown {
	allExact: boolean;
	/** Where the chat compacts by itself, in tokens (null when Off or no window). */
	autoAtTokens: number | null;
	/** The share of the window used, 0 to 100 (null without a window size). */
	percentUsed: number | null;
	rows: BreakdownRow[];
	total: number | null;
	used: number;
	/** True when `used` is the model's own count of the last request. */
	usedExact: boolean;
}

interface BreakdownInput {
	/** The auto-compact point as a share of the window (null: Off). */
	autoAt: number | null;
	parts: CountedPart[];
	/** What the model reported for the last reply (prompt + output), or null before the first reply. */
	realUsed: number | null;
	/** The model's window in tokens, or null when not known. */
	total: number | null;
}

export function buildBreakdown({ autoAt, parts, realUsed, total }: BreakdownInput): Breakdown {
	const kept = PART_ORDER.map((key) => parts.find((p) => p.key === key)).filter((p): p is CountedPart => p !== undefined && p.tokens > 0);
	const sum = kept.reduce((n, p) => n + p.tokens, 0);
	let counted = kept.map((p) => ({ ...p }));
	let formatting = 0;
	let used = sum;
	let usedExact = false;

	if (realUsed !== null && realUsed > 0) {
		usedExact = true;
		used = realUsed;

		if (realUsed >= sum) formatting = realUsed - sum;
		else {
			// the parts overshoot the model's own count (rough counts, or a result stubbed to fit): shrink them into it
			const scale = realUsed / sum;

			counted = counted.map((p) => ({ ...p, exact: false, tokens: Math.floor(p.tokens * scale) }));

			const biggest = counted.reduce((best, p, i) => (p.tokens > counted[best].tokens ? i : best), 0);

			counted[biggest].tokens += realUsed - counted.reduce((n, p) => n + p.tokens, 0);
		}
	}

	const rows: BreakdownRow[] = counted.map((p) => ({ exact: p.exact, key: p.key, share: null, tokens: p.tokens }));

	if (formatting > 0) rows.push({ exact: true, key: 'formatting', share: null, tokens: formatting });

	let answer = 0;
	let free = 0;

	if (total !== null && total > 0) {
		answer = Math.min(Math.round(total * (1 - COMPACTION.REQUEST_LIMIT)), Math.max(0, total - used));
		free = Math.max(0, total - used - answer);
		rows.push({ exact: true, key: 'answer', share: null, tokens: answer }, { exact: true, key: 'free', share: null, tokens: free });
	}

	const withShare = rows.map((r) => ({ ...r, share: total !== null && total > 0 ? r.tokens / total : null }));

	return {
		allExact: counted.every((p) => p.exact),
		autoAtTokens: total !== null && total > 0 && autoAt !== null ? Math.round(total * autoAt) : null,
		percentUsed: total !== null && total > 0 ? (used / total) * 100 : null,
		rows: withShare,
		total: total !== null && total > 0 ? total : null,
		used,
		usedExact
	};
}

export type ContextLevel = 'ok' | 'compacting' | 'critical' | 'neutral';

export interface ContextStatus {
	/** The shape of the dot beside the words (StatusDot: filled green, hollow ring, red). */
	dot: DotState;
	level: ContextLevel;
	text: string;
}

/** Colour AND shape AND words: filled green dot = room left, hollow ring = will compact, red dot = trimming. */
export function contextStatus(percentUsed: number | null, autoAt: number | null): ContextStatus {
	if (percentUsed === null) return { dot: 'stopped', level: 'neutral', text: 'The window size is not known yet' };

	if (percentUsed >= COMPACTION.REQUEST_LIMIT * 100) {
		return autoAt === null
			? { dot: 'down', level: 'critical', text: 'Nearly full, and auto-compact is off' }
			: { dot: 'down', level: 'critical', text: 'Old tool results are being dropped' };
	}

	if (autoAt !== null && percentUsed >= autoAt * 100) {
		return { dot: 'stopped', level: 'compacting', text: 'Will compact before your next message' };
	}

	return { dot: 'running', level: 'ok', text: 'Room left' };
}

export function formatTokens(tokens: number): string {
	if (tokens < 1000) return String(Math.round(tokens));

	return `${Math.round(tokens / 100) / 10}K`;
}

export function percentLabel(share: number | null): string {
	if (share === null) return '';

	if (share > 0 && share < 0.005) return '<1%';

	return `${Math.round(share * 100)}%`;
}
