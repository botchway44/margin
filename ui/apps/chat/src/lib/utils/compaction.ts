import { COMPACTION } from '#lib/constants/compaction.constants.ts';
import { AttachmentType } from '#lib/enums/attachment.enums.ts';
import { MessageRole, MessageType } from '#lib/enums/chat.enums.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import { episodesDir } from './episodes-dir';
import { tokenScale } from './token-scale';

/** What the model is told about the saved files, appended to the summary it reads. */
export function episodesHint(convId: string): string {
	const dir = episodesDir(convId);

	if (!dir) return '';

	return COMPACTION.EPISODES_HINT.replace('{dir}', dir);
}

/**
 * What the model reads after the summary to find the stored notes: the manifest the store built (one line per note, the folder put in
 * where it says `{dir}`), or the old hint for a compaction saved before the manifest existed. The folder is looked up at every request, not
 * kept in the text, so a chat folder that moved does not leave a wrong path on a stored node. Empty when the folder is not known.
 */
export function manifestSection(manifest: string | undefined, convId: string): string {
	const text = (manifest ?? '').trim();

	if (!text) return episodesHint(convId);

	const dir = episodesDir(convId);

	return dir ? `\n\n${text.split('{dir}').join(dir)}` : '';
}

/**
 * The ledger lines the frame adds after the summary: the newest lines that fit in the frame budget (oldest dropped first),
 * under their heading. Empty when the node has none, so a chat without tools keeps the old frame exactly. `reserved` is what the
 * manifest already takes of the same budget.
 */
export function ledgerSection(ledger: string | undefined, reserved = 0): string {
	const lines = (ledger ?? '').split('\n').filter((line) => line.trim().length > 0);

	if (lines.length === 0) return '';

	const room =
		COMPACTION.MEMORY_FRAME_MAX_TOKENS * COMPACTION.CHARS_PER_TOKEN -
		COMPACTION.LEDGER_INTRO.length -
		reserved;
	const kept: string[] = [];
	let used = 0;

	for (let i = lines.length - 1; i >= 0; i--) {
		if (used + lines[i].length + 1 > room) break;

		kept.unshift(lines[i]);
		used += lines[i].length + 1;
	}

	return kept.length === 0 ? '' : `\n\n${COMPACTION.LEDGER_INTRO}\n${kept.join('\n')}`;
}

/** Whether a message belongs to the prefix every request keeps first. */
function isPrefix(message: DatabaseMessage): boolean {
	return message.role === MessageRole.SYSTEM || message.type === MessageType.ROOT;
}

/** Whether a message is a compaction node holding its summary. */
function isBoundary(message: DatabaseMessage): boolean {
	return message.type === MessageType.COMPACTION && message.content.trim().length > 0;
}

/**
 * Where each step of a message list starts. A step is what the model reads
 * as one unit: a user message, or an assistant message with the tool
 * results that follow it, so a cut never separates a tool call from its
 * result. The prefix and the compaction nodes are no steps.
 */
function stepStarts(messages: DatabaseMessage[]): number[] {
	const starts: number[] = [];

	messages.forEach((m, i) => {
		if (isPrefix(m) || m.type === MessageType.COMPACTION || m.role === MessageRole.TOOL) return;

		starts.push(i);
	});

	return starts;
}

/**
 * Applies the compaction boundary to a branch message list before it is
 * sent to the model: the system prefix, then the last compaction node as a
 * copy whose content frames its summary, then the steps it kept right
 * before it, then everything after it. Older compaction nodes and the steps
 * they summarized are dropped. The display row stays clean while the model
 * receives the framing.
 *
 * A list without a compaction node is returned as-is.
 */
export function sliceAtLastCompaction(messages: DatabaseMessage[]): DatabaseMessage[] {
	let boundary = -1;

	for (let i = messages.length - 1; i >= 0; i--) {
		// An empty compaction node is an interrupted compaction and carries
		// no summary, so it never acts as a boundary.
		if (isBoundary(messages[i])) {
			boundary = i;

			break;
		}
	}

	if (boundary === -1) return messages;

	const before = messages.slice(0, boundary);
	const compactionNode = messages[boundary];
	// A list that was already cut here (its node is framed) is cut again as it is: framing twice
	// would wrap the summary in its own intro.
	const framePrefix = COMPACTION.CONTEXT_TEMPLATE.split(COMPACTION.SUMMARY_PLACEHOLDER)[0];
	const alreadyFramed = compactionNode.content.startsWith(framePrefix);
	const manifest = manifestSection(compactionNode.manifest, compactionNode.convId);
	const framedNode: DatabaseMessage = alreadyFramed
		? compactionNode
		: {
				...compactionNode,
				// a replacement function keeps the summary literal: a string would read
				// $& or $$ in it as patterns
				content:
					COMPACTION.CONTEXT_TEMPLATE.replace(
						COMPACTION.SUMMARY_PLACEHOLDER,
						() => compactionNode.content
					) +
					ledgerSection(compactionNode.ledger, manifest.length) +
					manifest
			};
	const steps = before.filter((m) => !isPrefix(m) && m.type !== MessageType.COMPACTION);
	const starts = stepStarts(steps);
	const kept = Math.min(compactionNode.kept ?? 0, starts.length);
	const from = kept > 0 ? starts[starts.length - kept] : steps.length;

	return [
		...before.filter(isPrefix),
		framedNode,
		...steps.slice(from),
		...messages.slice(boundary + 1)
	];
}

/**
 * A rough token count for a message, enough to decide how much to keep. It counts the
 * text, the text of attachments (a PDF's extracted text, a text file) and a fixed size per
 * image. Real counts come from the server; this only has to be about right.
 */
export function estimateMessageTokens(message: DatabaseMessage): number {
	let chars = (message.content ?? '').length + (message.toolCalls ?? '').length;
	let images = 0;

	for (const extra of message.extra ?? []) {
		// a selected thing is its words AND its picture (both go to the model), plus the person's comment
		if (extra.type === AttachmentType.SELECTION) {
			chars += (extra.quote ?? '').length + extra.comment.length;

			if (extra.base64Url) images += 1;
		} else if ('content' in extra && typeof extra.content === 'string') chars += extra.content.length;
		else if ('base64Url' in extra) images += 1;
	}

	return Math.ceil((chars / COMPACTION.CHARS_PER_TOKEN) * tokenScale()) + images * COMPACTION.TOKENS_PER_IMAGE;
}

/**
 * How many of the last steps a compaction keeps as written: as many as fit in
 * `budgetTokens`, never more than `maxSteps`. Steps are counted from the end, so the
 * newest are kept first, and a step is never cut in half. Ten steps can be most of the
 * window, so counting steps alone leaves the context nearly full after a compaction.
 */
export function preserveWithinBudget(
	view: DatabaseMessage[],
	maxSteps: number,
	budgetTokens: number
): number {
	const starts = stepStarts(view);
	let kept = 0;
	let used = 0;

	for (let i = starts.length - 1; i >= 0 && kept < maxSteps; i--) {
		const end = i === starts.length - 1 ? view.length : starts[i + 1];
		const tokens = view.slice(starts[i], end).reduce((sum, m) => sum + estimateMessageTokens(m), 0);

		if (used + tokens > budgetTokens) break;

		used += tokens;
		kept += 1;
	}

	return kept;
}

/**
 * Where a compaction of the list the model reads cuts it: the summary
 * request sends what comes before the cut, the very prefix the model last
 * read, so the server reuses its cache, and the preserved steps after it
 * stay as written. Null when no step lies before the preserved ones.
 */
export function compactionCut(view: DatabaseMessage[], preserve: number): number | null {
	const starts = stepStarts(view);
	const folded = starts.length - preserve;

	if (folded < 1) return null;

	return preserve > 0 ? starts[folded] : view.length;
}

/**
 * A branch is compactable when the list the model reads holds at least one
 * step before the preserved ones: anything less has nothing worth
 * summarizing.
 */
export function canCompactMessages(messages: DatabaseMessage[], preserve: number): boolean {
	return compactionCut(sliceAtLastCompaction(messages), preserve) !== null;
}

/**
 * The context size the compaction shrank: the timings of the last stamped
 * message ahead of the node, i.e. what the branch carried when the summary
 * was requested. Null while nothing ahead of the node is stamped.
 */
export function compactionTokensBefore(
	messages: DatabaseMessage[],
	node: DatabaseMessage
): number | null {
	const nodeIndex = messages.findIndex((m) => m.id === node.id);
	const timings =
		nodeIndex > 0 ? lastContextBearingMessage(messages.slice(0, nodeIndex))?.timings : undefined;

	if (!timings) return null;

	const tokens = (timings.prompt_n ?? 0) + (timings.cache_n ?? 0) + (timings.predicted_n ?? 0);

	return tokens > 0 ? tokens : null;
}

/**
 * Returns the message carrying the current context size of the branch: the
 * latest assistant turn or compaction node holding timings. A compaction
 * node is stamped with the prompt timings of the reduced context by the
 * post-compaction pre-encode, so it supersedes earlier assistant turns.
 */
export function lastContextBearingMessage(
	messages: DatabaseMessage[]
): DatabaseMessage | undefined {
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i];

		if (m.role === MessageRole.ASSISTANT && m.timings) return m;

		if (m.type === MessageType.COMPACTION && m.timings) return m;
	}

	return undefined;
}

/**
 * Whether the notes kept so far still have room for another part: then a compaction adds a
 * summary of only the new messages and keeps these notes untouched. Too long (or none yet): the
 * whole conversation is summarized again.
 */
export function canAppendNotes(earlier: string | null): earlier is string {
	if (!earlier?.trim()) return false;

	return (
		Math.ceil((earlier.length / COMPACTION.CHARS_PER_TOKEN) * tokenScale()) <=
		COMPACTION.MAX_NOTES_TOKENS
	);
}

/** The earlier notes, untouched, followed by the summary of the part after them. */
export function appendNotes(earlier: string, segment: string): string {
	return `${earlier.trimEnd()}${COMPACTION.NOTES_SEPARATOR}${segment.trim()}`;
}
