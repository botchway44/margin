/**
 * C-468 slice B: one tool result is cut at the source, to a share of the window that is LEFT, so a single step can never push the next request past the window.
 *
 * It runs when the result is produced, in the one tool path margin-cli and the app both use, whatever the auto-compact setting (it does not read it). The whole text is saved
 * through the store (`saveOutput`, POST /api/outputs/save) and the model gets the head, the tail and a plain note naming `output_read` with the id and the offset, the same
 * pointer the store's own clips use (digest.py). What is stored and sent is the cut text, made once: a retry or a resend repeats it byte for byte, so the prompt cache holds.
 * The send-time `fitToContext` (85%) is a separate, later line of defence and is not touched.
 */
import { COMPACTION } from './constants/compaction.js';
import { tokenScale } from './token-scale.js';

/** One result may take at most this share of the window that is left (window minus what the request already carries). */
export const RESULT_SHARE = 0.25;
/** Never cut below this many tokens, however full the window is: a small result is never touched. */
export const RESULT_FLOOR_TOKENS = 2000;
/** The head's share of what is kept (the end of a result often holds the answer, so the tail keeps the rest), as the store's own clip does. */
const HEAD_SHARE = 0.8;
/** output_read gives at most this many characters per call (store/src/chatstore/digest.py READ_MAX). */
const READ_PAGE = 8000;
/** The tools whose answer is never cut: output_read's page is already bounded, and cutting it would send the model round in a circle. */
const NEVER_CUT = new Set(['output_read']);

/** How full the request is now, in tokens (the same estimate the compaction uses): set from the request each model call carried, and raised by each result added since. */
export class ContextFill {
	private tokens = 0;

	get(): number {
		return this.tokens;
	}

	/** A request is about to be sent (or the server counted it): this is how much it carries. */
	set(tokens: number): void {
		this.tokens = Math.max(0, Math.floor(tokens));
	}

	/** A result was added to the run: the next result of the same step sees it. */
	add(tokens: number): void {
		this.tokens += Math.max(0, Math.floor(tokens));
	}
}

export interface CapOptions {
	/** The tool that made the result. */
	tool: string;
	/** The model's window in tokens, or null/0 when it is not known (then nothing is cut). */
	windowTokens: number | null | undefined;
	/** How full the request already is, in tokens. */
	fill: number;
	/** Keeps the whole text and returns its id, or null when it could not be kept. */
	save(text: string, tool: string): Promise<string | null>;
}

export interface CappedResult {
	content: string;
	cut: boolean;
}

/** The most characters one result may have, given the window and its fill. */
export function resultCharLimit(windowTokens: number, fill: number): number {
	const left = Math.max(0, windowTokens - fill);
	const tokens = Math.max(RESULT_FLOOR_TOKENS, Math.floor(left * RESULT_SHARE));

	return Math.floor((tokens * COMPACTION.CHARS_PER_TOKEN) / tokenScale());
}

export async function capToolResult(content: string, options: CapOptions): Promise<CappedResult> {
	const { windowTokens } = options;

	if (!windowTokens || windowTokens <= 0 || NEVER_CUT.has(options.tool)) return { content, cut: false };

	const limit = resultCharLimit(windowTokens, options.fill);

	if (content.length <= limit) return { content, cut: false };

	const head = Math.floor(limit * HEAD_SHARE);
	const tail = limit - head;
	const hidden = content.length - head - tail;
	const id = await options.save(content, options.tool);
	const how = id
		? `The whole text is saved: read the rest with output_read id=${id} offset=${head} length=${READ_PAGE} (${READ_PAGE} characters at most per call; the next page starts at offset=${head + READ_PAGE}).`
		: `The rest could not be saved: run ${options.tool} again with a narrower request.`;
	const note = `[... ${hidden} characters not shown (characters ${head} to ${head + hidden} of ${content.length}): this result from ${options.tool} was too big for the space left in the context. ${how}]`;

	return {
		content: `${content.slice(0, head).trimEnd()}\n\n${note}\n\n${content.slice(content.length - tail).trimStart()}${id ? `\n\n[full text: output_read id=${id}]` : ''}`,
		cut: true
	};
}
