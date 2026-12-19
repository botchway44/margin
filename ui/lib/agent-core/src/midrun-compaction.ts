/**
 * Compaction in the middle of a long run.
 *
 * Normal compaction happens when the user sends a message. A run (the model calling tools turn after turn) can
 * fill the window long before the user sends another one, so before each model call the run's messages are
 * checked: past the auto-compact point (70% unless changed) of the window, the older part of the RUN is replaced, in that request only, by a summary.
 * Nothing stored changes: the chat keeps every message, and the ordinary compaction still works from the full
 * text at the user's next message.
 * The size it checks is the server's real prompt size of the last reply plus an estimate of what was added since (real-size.ts); the estimate alone
 * decides when no valid real size exists (first request, after a compaction, after an overflow retry).
 *
 * Rules that keep the request valid:
 *   - the cut falls between steps, never inside one: the kept part never starts with a tool result, so a tool
 *     call is never separated from its result (every tool message keeps the assistant call before it);
 *   - the leading system messages stay as they are (notes, the pins block, instructions); a pin note (`pinDelta`) in the replaced part moves into the summary message;
 *   - the newest steps stay word for word (a token budget);
 *   - once a summary exists it is reapplied to every later call of the run, so the start of the request stays
 *     the same and the server's cache keeps working; when the run grows again the summary and the next old
 *     part are summarized together.
 */
import { COMPACTION } from './constants/compaction.js';
import { MessageRole } from './enums.js';
import type { ApiChatMessageData, CoreTimings } from './types.js';
import { estimateApiMessageTokens, estimateRequestTokens } from './context-fit.js';
import { type CompactionRecord, replacedHash } from './midrun-record.js';
import { RealSize } from './real-size.js';

/** At least this much has to be replaced for a summary to be worth writing. */
export const MIN_TOKENS_TO_SUMMARIZE = 2000;
const KEEP_FRACTION = 0.2;
const KEEP_MAX_TOKENS = 8000;
/** When the model asks (compact_context): the run is summarized down to this share of the window. */
const ASKED_FRACTION = 0.35;

export const SUMMARY_NOTE =
	'[Summary of the earlier part of this task. The context was filling up, so those steps were replaced by this summary in this request. Their exact text is not in this request: trust what it says, and run a tool again if you need a detail it does not give.]';

export function leadingSystemCount(messages: ApiChatMessageData[]): number {
	let n = 0;

	while (n < messages.length && messages[n].role === MessageRole.SYSTEM) n++;

	return n;
}

/**
 * Where the kept part starts: the newest steps that fit `keepTokens` are kept, and the cut is moved back until it
 * is not a tool result. Null when there is not enough before the cut to be worth summarizing.
 */
export function chooseCut(messages: ApiChatMessageData[], from: number, keepTokens: number): number | null {
	let kept = 0;
	let cut = messages.length;

	while (cut > from + 1) {
		const next = estimateApiMessageTokens(messages[cut - 1]);

		if (kept + next > keepTokens) break;

		kept += next;
		cut--;
	}

	// the newest step always stays: the model has to continue from it (the last message that is not a tool result
	// starts it, together with the tool results after it)
	let newestStep = messages.length - 1;

	while (newestStep > from && messages[newestStep].role === MessageRole.TOOL) newestStep--;

	cut = Math.min(cut, newestStep);

	// never start the kept part with a tool result (its call would be left behind)
	while (cut > from && messages[cut]?.role === MessageRole.TOOL) cut--;

	if (cut <= from) return null;

	const replaced = estimateRequestTokens(messages.slice(from, cut));

	return replaced >= MIN_TOKENS_TO_SUMMARIZE ? cut : null;
}

export interface RunState {
	/** messages[systemEnd .. replacedUpTo) of the run's own list are replaced by `summary` */
	replacedUpTo: number;
	summary: string;
}

export function summaryMessage(summary: string, pinNotes = ''): ApiChatMessageData {
	return { content: `${SUMMARY_NOTE}\n\n${summary}${pinNotes}`, role: MessageRole.USER };
}

// a pin note (utils/pins-block.ts) is fenced with its own 24-character token
const PIN_NOTE = /<pin-update-([0-9a-f]{24})>[\s\S]*?<\/pin-update-\1>/g;

/**
 * The pin notes inside the messages a mid-run summary replaces. A mid-run compaction does not rebuild the pins block (only the ordinary one does), so a
 * pin change told in a replaced message would be lost: its note goes after the summary instead, in the same order, so the bytes stay the same on every call.
 */
function pinNotesOf(replaced: ApiChatMessageData[]): string {
	const textOf = (m: ApiChatMessageData): string =>
		typeof m.content === 'string'
			? m.content
			: (m.content ?? []).map((part) => ('text' in part && typeof part.text === 'string' ? part.text : '')).join('\n');
	const notes = replaced.filter((m) => m.role === MessageRole.USER).flatMap((m) => textOf(m).match(PIN_NOTE) ?? []);

	return notes.length ? `\n\n${notes.join('\n\n')}` : '';
}

/** The run's messages with the earlier part replaced by its summary. */
export function applyState(messages: ApiChatMessageData[], state: RunState | undefined): ApiChatMessageData[] {
	if (!state) return messages;

	const systemEnd = leadingSystemCount(messages);

	return [...messages.slice(0, systemEnd), summaryMessage(state.summary, pinNotesOf(messages.slice(systemEnd, state.replacedUpTo))), ...messages.slice(state.replacedUpTo)];
}

/** Every tool message has the assistant message that called it before it (the shape a server requires). */
export function toolCallsArePaired(messages: ApiChatMessageData[]): boolean {
	const called = new Set<string>();

	for (const m of messages) {
		if (m.role === MessageRole.ASSISTANT) for (const c of m.tool_calls ?? []) if (c.id) called.add(c.id);

		if (m.role === MessageRole.TOOL && m.tool_call_id && !called.has(m.tool_call_id)) return false;
	}

	return true;
}

export interface MidRunDeps {
	/** True when automatic compaction is switched on. */
	enabled: () => boolean;
	/** The share of the window where it fires (the auto-compact setting, utils/compaction-setting.ts); the default when not given. */
	threshold?: () => number;
	/** The model's window in tokens (null: unknown, so nothing is done). */
	windowTokens: () => number | null;
	/** What a request adds to the messages: the notes, the tool definitions. */
	extraTokens: (convId: string) => number;
	/** Writes the summary of these messages (throws when it cannot). */
	summarize: (messages: ApiChatMessageData[]) => Promise<string>;
	onEvent?: (kind: string, data: object, convId: string) => void;
	/** A new summary now stands for the older part of the run: save it (utils/midrun-record.ts). A failure here never fails the call. */
	onSaved?: (convId: string, record: CompactionRecord) => Promise<void> | void;
}

export class MidRunCompactor {
	private states = new Map<string, RunState>();
	// chats whose model asked for a compaction (compact_context): the next prepare summarizes, whatever the size
	private requested = new Set<string>();
	// the server's real prompt size of the last reply (real-size.ts): the trigger's measure when it is valid
	private real = new RealSize();

	constructor(private deps: MidRunDeps) {}

	/** True when this chat has a summary in force. */
	active(convId: string): boolean {
		return this.states.has(convId);
	}

	/** The model asked for it (compact_context): the next `prepare` of this chat summarizes the older part of the run, once. */
	requestCompaction(convId: string): void {
		this.requested.add(convId);
	}

	/** The server counted the reply to the request `prepare` just built (timings `prompt_n` + `cache_n`): the next `prepare` measures from it. */
	observeReply(convId: string, timings: CoreTimings | undefined): void {
		this.real.observe(convId, timings);
	}

	/** A new run starts: forget the last one's summary. */
	reset(convId: string): void {
		this.real.reset(convId);
		this.states.delete(convId);
		this.requested.delete(convId);
	}

	/**
	 * Takes back a summary saved before a reload, if it still describes this run: the messages it replaced are exactly the ones in this list
	 * (same fingerprint) and the kept part does not start inside a step. Anything else is refused (false) and the run summarizes again when it has to.
	 */
	restore(convId: string, messages: ApiChatMessageData[], saved: CompactionRecord): boolean {
		try {
			const systemEnd = leadingSystemCount(messages);
			const replacedUpTo = systemEnd + saved.replaced;

			if (saved.replaced < 1 || replacedUpTo >= messages.length) return false;

			if (messages[replacedUpTo].role === MessageRole.TOOL) return false;

			if (replacedHash(messages, systemEnd, replacedUpTo) !== saved.prefixHash) return false;

			this.states.set(convId, { replacedUpTo, summary: saved.summary });

			return true;
		} catch {
			return false;
		}
	}

	/** The messages to send for this model call. Never throws: a failure sends the messages as they were. */
	async prepare(convId: string, messages: ApiChatMessageData[], forceBelowTokens?: number): Promise<ApiChatMessageData[]> {
		const before = this.states.get(convId);
		const realSize = forceBelowTokens === undefined ? this.real.size(convId, messages, before?.replacedUpTo) : null;
		const out = await this.build(convId, messages, forceBelowTokens, realSize);

		// the request now built is the one the next reply measures; the number used above is spent
		this.real.mark(convId, messages, this.states.get(convId)?.replacedUpTo, forceBelowTokens === undefined);

		return out;
	}

	private async build(convId: string, messages: ApiChatMessageData[], forceBelowTokens: number | undefined, realSize: number | null): Promise<ApiChatMessageData[]> {
		const state = this.states.get(convId);
		let current = applyState(messages, state);
		const first = current;
		// the model asked for it: summarize down to a third of the window, whatever the automatic point says
		const asked = this.requested.delete(convId);
		const windowNow = this.deps.windowTokens();

		if (asked && forceBelowTokens === undefined && windowNow) forceBelowTokens = Math.floor(windowNow * ASKED_FRACTION);

		try {
			const window = this.deps.windowTokens();

			// `forceBelowTokens`: the server just refused a request as too big, so summarize now, whatever the auto-compact setting says
			if ((forceBelowTokens === undefined && !this.deps.enabled()) || !window) return current;

			const limit = forceBelowTokens ?? Math.floor(window * (this.deps.threshold?.() ?? COMPACTION.AUTO_THRESHOLD));
			const estimated = () => estimateRequestTokens(current) + this.deps.extraTokens(convId);
			// before the first compaction of this call the measure is the server's real size (+ what was added since); after it, the estimate
			const size = () => (current === first && realSize !== null ? realSize : estimated());

			if (size() <= limit) return current;

			const systemEnd = leadingSystemCount(current);
			// work on the run's own list so the cut index stays valid for later calls
			const from = state ? state.replacedUpTo : systemEnd;
			const keep = Math.min(KEEP_MAX_TOKENS, Math.floor(window * KEEP_FRACTION));
			const cut = chooseCut(messages, from, keep);

			if (cut === null) return current;

			const toSummarize = [...(state ? [summaryMessage(state.summary)] : []), ...messages.slice(from, cut)];
			const started = Date.now();

			this.deps.onEvent?.(
				'compaction.midrun_start',
				{ before: size(), messagesSummarized: toSummarize.length, window },
				convId
			);

			const summary = (await this.deps.summarize(toSummarize)).trim();

			if (!summary) throw new Error('the summary was empty');

			const next: RunState = { replacedUpTo: cut, summary };

			this.states.set(convId, next);
			current = applyState(messages, next);
			await this.save(convId, messages, next);
			this.deps.onEvent?.(
				'compaction.midrun_ok',
				{ after: size(), ms: Date.now() - started, summaryChars: summary.length },
				convId
			);
		} catch (error) {
			this.deps.onEvent?.(
				'compaction.midrun_failed',
				{ error: error instanceof Error ? error.message : String(error) },
				convId
			);
		}

		return current;
	}

	private async save(convId: string, messages: ApiChatMessageData[], state: RunState): Promise<void> {
		try {
			const systemEnd = leadingSystemCount(messages);

			await this.deps.onSaved?.(convId, {
				prefixHash: replacedHash(messages, systemEnd, state.replacedUpTo),
				replaced: state.replacedUpTo - systemEnd,
				summary: state.summary
			});
		} catch {
			/* a failed save costs one more summary after a reload; the run goes on */
		}
	}
}
