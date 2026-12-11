/**
 * Background pre-summary, the pure rules (C-23, docs/plans/c23-background-presummary.md, slice 1). Plain data in, plain data out:
 * no store, no fetch, no timers. The runner (slice 3) and the swap-in (slice 4) call these and only these to decide.
 *
 * A "draft" is the summary of the start of a chat, written early while nothing else happens. It is tied to the messages it
 * covers (their ids and a hash of their text), not to the branch leaf, so a change after the covered part keeps it.
 * All sizes are tokens, and all window shares are whole percents compared as integers (no 0.1 + 0.2 surprises).
 */
import { PRESUMMARY } from '#lib/constants/compaction.constants.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import { AUTO_COMPACT_DEFAULT } from '#lib/utils/compaction-setting.ts';
import { fingerprint } from '#lib/utils/text-fingerprint.ts';

/** What the rules read of a message. A DatabaseMessage fits. */
export type PresummaryMessage = Pick<DatabaseMessage, 'id' | 'content'> & Partial<Pick<DatabaseMessage, 'toolCalls' | 'extra'>>;

/** A stored draft (plan 3.3). Kept per chat, in memory. */
export interface PresummaryDraft {
	/** Whether it was written to be appended to earlier notes (then `notesHash` says which). */
	append: boolean;
	/** The last compaction node the draft builds on, or null. */
	baseNodeId: string | null;
	convId: string;
	coveredHash: string;
	/** The ids of the messages it summarized, in order, from the start after the last compaction. */
	coveredIds: string[];
	createdAt: number;
	/** How many steps it left uncovered. */
	kept: number;
	/** Who wrote it. */
	model: string;
	/** Hash of the earlier notes it was appended to (see `notesKey`), or null. */
	notesHash: string | null;
	/** Hash of the prompt, the writer and the steps kept (see `recipeKey`). */
	recipe: string;
	/** The new text only, not joined with earlier notes. */
	summary: string;
}

/** What is true now, to judge a draft against. `path` is the same list the draft was cut from: the messages after the last compaction. */
export interface DraftContext<M extends PresummaryMessage = PresummaryMessage> {
	baseNodeId: string | null;
	convId: string;
	notesHash: string | null;
	path: readonly M[];
	recipe: string;
}

export type DraftDropReason =
	| 'base-changed'
	| 'covers-past-cut'
	| 'notes-changed'
	| 'not-a-prefix'
	| 'other-chat'
	| 'recipe-changed'
	| 'text-changed';

export type DraftCheck = { valid: true } | { reason: DraftDropReason; valid: false };

export type DraftAssessment =
	| { kind: 'none' }
	| { kind: 'invalid'; reason: DraftDropReason }
	| { cut: number; gapTokens: number; kind: 'usable' }
	| { gapTokens: number; kind: 'behind' };

export type PrepareReason =
	| 'after-failure'
	| 'below-point'
	| 'busy'
	| 'draft-current'
	| 'memory-short'
	| 'nothing-to-cut'
	| 'setting-off'
	| 'small-model-busy'
	| 'start'
	| 'window-unknown';

export interface PrepareInput {
	/** The auto-compact fraction (autoCompactFraction), null when Off. */
	autoAt: number | null;
	/** What `assessDraft` said, by kind. */
	draft: DraftAssessment['kind'];
	/** The pre-summary setting. */
	enabled: boolean;
	/** The chat's estimated size now (estimateBranchTokens). */
	estimatedTokens: number;
	/** `compactionCut` is not null. */
	hasCut: boolean;
	/** No reply streaming, no agent run, no compaction, the model idle, and the quiet wait over. The runner decides it. */
	idle: boolean;
	/** `memoryIsShort` for the two models. */
	memoryShort: boolean;
	/** `retryBlocked`. */
	retryBlocked: boolean;
	/** The store says the small model lane is free. */
	smallModelFree: boolean;
	/** The context window in tokens, when the server told it. */
	windowTokens: number | undefined;
}

/** The share of the window (whole percent) above which a draft is prepared: the auto point minus the lead. Off measures from the default point. */
export function presummaryStartPercent(autoAt: number | null): number {
	const autoPercent = autoAt === null ? AUTO_COMPACT_DEFAULT : Math.round(autoAt * 100);

	return autoPercent - PRESUMMARY.LEAD_POINTS;
}

/** True when `tokens` is more than `percent` of the window. Strict, like `shouldAutoCompact`. Integer maths. */
function overPercent(tokens: number, percent: number, windowTokens: number): boolean {
	return tokens * 100 > windowTokens * percent;
}

/** Should a draft be prepared now? The reason is for the log line; `start` is the answer. */
export function shouldPrepare(input: PrepareInput): { reason: PrepareReason; start: boolean } {
	const no = (reason: PrepareReason) => ({ reason, start: false });

	if (!input.enabled) return no('setting-off');

	if (!input.windowTokens || input.windowTokens <= 0) return no('window-unknown');

	if (!overPercent(input.estimatedTokens, presummaryStartPercent(input.autoAt), input.windowTokens)) return no('below-point');

	if (!input.hasCut) return no('nothing-to-cut');

	if (input.draft === 'usable') return no('draft-current');

	if (!input.idle) return no('busy');

	if (!input.smallModelFree) return no('small-model-busy');

	if (input.memoryShort) return no('memory-short');

	if (input.retryBlocked) return no('after-failure');

	return { reason: 'start', start: true };
}

/** A window size that can be trusted: a finite number above zero. Anything else means "unsure", and unsure never uses or retries a draft. */
function isUsableWindow(windowTokens: number): boolean {
	return Number.isFinite(windowTokens) && windowTokens > 0;
}

/** After a failed draft: blocked until the chat has grown by the retry share of the window past the size it failed at. */
export function retryBlocked(failedAtTokens: number | null, estimatedTokens: number, windowTokens: number): boolean {
	if (!isUsableWindow(windowTokens) || !Number.isFinite(estimatedTokens)) return true;

	if (failedAtTokens === null) return false;

	if (!Number.isFinite(failedAtTokens)) return true;

	return (estimatedTokens - failedAtTokens) * 100 < windowTokens * PRESUMMARY.RETRY_GROWTH_PERCENT;
}

/** The skip-silently rule's input: free memory below what two models need. A reading that could not be taken is not "short". */
export function memoryIsShort(freeBytes: number | null, neededBytes: number): boolean {
	return freeBytes !== null && freeBytes < neededBytes;
}

function attachmentSize(extra: NonNullable<PresummaryMessage['extra']>[number]): number {
	if ('content' in extra && typeof extra.content === 'string') return extra.content.length;

	return 'base64Url' in extra && typeof extra.base64Url === 'string' ? extra.base64Url.length : 0;
}

/** One message as text for the hash: its text, its tool calls and the size of each attachment, every part length-prefixed so nothing can slide between parts. */
function messageText(message: PresummaryMessage): string {
	const calls = message.toolCalls ?? '';
	const sizes = (message.extra ?? []).map(attachmentSize).join(',');

	return `${message.id.length}:${message.id}|${message.content.length}:${message.content}|${calls.length}:${calls}|${sizes}`;
}

/** The key of the messages a draft covers: their ids in order and a short hash of their text and attachment sizes. */
export function coveredKey(messages: readonly PresummaryMessage[]): { hash: string; ids: string[] } {
	return { hash: fingerprint(messages.map(messageText).join('\n')), ids: messages.map((m) => m.id) };
}

/** What a draft is built with: the compaction prompt, the chat's system prompt, the writer and the steps kept. Any change makes an old draft wrong. */
export function recipeKey(parts: { preserveSteps: number; preserveTokens: number; prompt: string; systemPrompt: string; writer: string }): string {
	return fingerprint(JSON.stringify([parts.prompt, parts.systemPrompt, parts.writer, parts.preserveSteps, parts.preserveTokens]));
}

/** The key of the earlier notes a draft was appended to; null when there were none. */
export function notesKey(notes: string | null): string | null {
	return notes === null ? null : fingerprint(notes);
}

/** Is a stored draft still about this chat as it is now? Never true when unsure. */
export function draftIsValid(draft: PresummaryDraft, now: DraftContext): DraftCheck {
	const no = (reason: DraftDropReason): DraftCheck => ({ reason, valid: false });

	if (draft.convId !== now.convId) return no('other-chat');

	if (draft.baseNodeId !== now.baseNodeId) return no('base-changed');

	if (draft.recipe !== now.recipe) return no('recipe-changed');

	// `append` and "has a notes hash" must agree (plan 3.3): a draft that disagrees with itself is never used.
	if (draft.append !== (draft.notesHash !== null)) return no('notes-changed');

	if (draft.notesHash !== now.notesHash) return no('notes-changed');

	const count = draft.coveredIds.length;

	if (count === 0 || now.path.length < count || draft.coveredIds.some((id, i) => now.path[i].id !== id)) return no('not-a-prefix');

	if (coveredKey(now.path.slice(0, count)).hash !== draft.coveredHash) return no('text-changed');

	return { valid: true };
}

/**
 * (`tokensOf` is `estimateMessageTokens` from utils/compaction.ts in the app; a parameter keeps these rules free of global state.)
 * Can the draft be swapped in at today's `cut` (an index into `now.path`, from `compactionCut`)? The gap is the tokens of the
 * messages between what the draft covers and the cut; at most the gap share of the window is usable, and those messages stay as
 * written. A draft that covers past the cut is not usable: it would keep fewer steps than the setting asks.
 * `behind` is a valid draft to replace while idle. `none` and `invalid` mean no draft to use.
 */
export function assessDraft<M extends PresummaryMessage>(
	draft: PresummaryDraft | null,
	now: DraftContext<M>,
	cut: number,
	windowTokens: number,
	tokensOf: (message: M) => number
): DraftAssessment {
	if (!draft) return { kind: 'none' };

	const check = draftIsValid(draft, now);

	if (!check.valid) return { kind: 'invalid', reason: check.reason };

	const covered = draft.coveredIds.length;

	if (covered > cut) return { kind: 'invalid', reason: 'covers-past-cut' };

	const gapTokens = now.path.slice(covered, cut).reduce((sum, m) => sum + tokensOf(m), 0);

	// An unknown window cannot say the gap is small: the draft is kept but not used.
	if (!isUsableWindow(windowTokens)) return { gapTokens, kind: 'behind' };

	return overPercent(gapTokens, PRESUMMARY.MAX_GAP_PERCENT, windowTokens)
		? { gapTokens, kind: 'behind' }
		: { cut: covered, gapTokens, kind: 'usable' };
}
