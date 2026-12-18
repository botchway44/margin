/**
 * search_chats core: parameter parsing, matching and formatting. Data comes through a loader, so this has no IndexedDB access.
 * Only user and assistant text on the visible branch is searched and shown, so tool output (e.g. older search results) cannot match.
 */

import { filterByLeafNodeId } from './branching';
import { formatLocalIso } from './format-local-iso';
import {
	SEARCH_CHATS_CUT_NOTICE,
	SEARCH_CHATS_DATE_REGEX,
	SEARCH_CHATS_DATE_TIME_REGEX,
	SEARCH_CHATS_ELLIPSIS,
	SEARCH_CHATS_EXCERPT_LEAD_RATIO,
	SEARCH_CHATS_EXCERPT_RECENTER_RATIO,
	SEARCH_CHATS_FIELD_SEPARATOR,
	SEARCH_CHATS_HELP,
	SEARCH_CHATS_ID_MAX_CHARS,
	SEARCH_CHATS_LIMIT_CHATS_DEFAULT,
	SEARCH_CHATS_LIMIT_CHATS_MAX,
	SEARCH_CHATS_LIMIT_MESSAGES_DEFAULT,
	SEARCH_CHATS_LIMIT_MESSAGES_MAX,
	SEARCH_CHATS_MAX_IDS,
	SEARCH_CHATS_MAX_PATTERNS,
	SEARCH_CHATS_MESSAGE_CHARS_DEFAULT,
	SEARCH_CHATS_MESSAGE_CHARS_MAX,
	SEARCH_CHATS_MESSAGE_CHARS_MIN,
	SEARCH_CHATS_OUTPUT_MAX_CHARS,
	SEARCH_CHATS_PATTERN_MAX_CHARS,
	SEARCH_CHATS_TOOL_KEY
} from '#lib/constants/search-chats.ts';
import { MessageRole } from '#lib/enums/chat.enums.ts';
import { SearchChatsMessageSelection, SearchChatsOrder } from '#lib/enums/tools.enums.ts';
import type { DatabaseConversation, DatabaseMessage } from '#lib/types/database.js';

export class SearchChatsError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SearchChatsError';
	}
}

/** What the model reads when the tool fails: the message, then the full usage (kept out of the tool definition to keep every request short). */
export function searchChatErrorText(message: string): string {
	return `Error: ${message}\n${SEARCH_CHATS_HELP}`;
}

export interface SearchChatsParams {
	byConvIds?: string[];
	byMatches?: string[];
	/** Inclusive, ms since epoch */
	fromTimestamp?: number;
	/** Exclusive, ms since epoch */
	toTimestamp?: number;
	order: SearchChatsOrder;
	limitChats: number;
	offsetChats: number;
	limitMessages: number;
	messageSelection: SearchChatsMessageSelection;
	maxMessageChars: number;
	includeCurrent: boolean;
}

export interface SearchChatsTimeRange {
	from?: number;
	to?: number;
}

/** One hit of the store's word search: a message, or a chat title (`kind` 'chat', `id` is the chat) */
export interface SearchChatsHit {
	convId: string;
	id: string;
	kind: 'message' | 'chat';
	score: number;
}

export interface SearchChatsLoader {
	/** Messages of the given conversations (all for `null`); with `range`, only of conversations with a message in [from, to) */
	messages(convIds: string[] | null, range?: SearchChatsTimeRange): Promise<DatabaseMessage[]>;
	/** The store's ranked word search (FTS5): best hits first, within the chats and the time range */
	find(words: string, convIds: string[] | null, range?: SearchChatsTimeRange): Promise<SearchChatsHit[]>;
}

/** Tool policy with search_chats disabled, for rows that predate the tool */
export function withSearchChatsDisabled(disabledTools: string[] = []): string[] {
	return disabledTools.includes(SEARCH_CHATS_TOOL_KEY)
		? disabledTools
		: [...disabledTools, SEARCH_CHATS_TOOL_KEY];
}

/** `text.slice(start, end)` without cutting a surrogate pair in half */
function sliceText(text: string, start: number, end: number = text.length): string {
	const isHigh = (i: number) => {
		const code = text.charCodeAt(i);

		return code >= 0xd800 && code <= 0xdbff;
	};

	if (start > 0 && isHigh(start - 1)) start++;

	if (end > start && end < text.length && isHigh(end - 1)) end--;

	return text.slice(start, Math.max(start, end));
}

function isCalendarDate(year: number, month: number, day: number): boolean {
	const date = new Date(Date.UTC(year, month - 1, day));

	return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function stringList(
	raw: unknown,
	name: string,
	maxEntries: number,
	maxChars: number
): string[] | undefined {
	if (raw === undefined || raw === null) return undefined;

	const list = typeof raw === 'string' ? [raw] : raw;

	if (!Array.isArray(list) || !list.every((v) => typeof v === 'string' && v.trim() !== '')) {
		throw new SearchChatsError(`${name} must be an array of non-empty strings`);
	}

	if (list.length === 0) return undefined;

	if (list.length > maxEntries) {
		throw new SearchChatsError(`${name} takes at most ${maxEntries} entries`);
	}

	if (list.some((v) => v.length > maxChars)) {
		throw new SearchChatsError(`${name} entries must be at most ${maxChars} characters`);
	}

	return list.map((v) => v.trim());
}

function integer(raw: unknown, name: string, min: number, max: number, fallback: number): number {
	if (raw === undefined || raw === null || raw === '') return fallback;

	const n = Number(raw);

	if (!Number.isInteger(n) || n < min || n > max) {
		throw new SearchChatsError(`${name} must be an integer from ${min} to ${max}`);
	}

	return n;
}

function oneOf<T extends string>(raw: unknown, name: string, options: T[], fallback: T): T {
	if (raw === undefined || raw === null || raw === '') return fallback;

	const value = String(raw).toLowerCase() as T;

	if (!options.includes(value)) {
		throw new SearchChatsError(`${name} must be one of: ${options.join(', ')}`);
	}

	return value;
}

/** ISO 8601 date or date-time; without an offset it is the user's local time */
function timestamp(raw: unknown, name: string): number | undefined {
	if (raw === undefined || raw === null || raw === '') return undefined;

	const error = new SearchChatsError(
		`${name} must be an ISO 8601 date or date-time, e.g. 2026-11-10 or 2026-11-10T14:30 (local time unless an offset is given)`
	);

	if (typeof raw !== 'string') throw error;

	const value = raw.trim().replace(' ', 'T');
	const isDate = SEARCH_CHATS_DATE_REGEX.test(value);

	if (!isDate && !SEARCH_CHATS_DATE_TIME_REGEX.test(value)) throw error;

	const [year, month, day] = value.slice(0, 10).split('-').map(Number);

	// Date.parse rolls 2026-02-30T10:00 over to March, it does not reject it
	if (!isCalendarDate(year, month, day)) throw error;

	let ms: number;

	if (isDate) {
		// Date.parse reads a date-only string as UTC midnight, the user means local midnight
		ms = new Date(year, month - 1, day).getTime();
	} else {
		const [hours, minutes, seconds = 0] = value
			.slice(11, 19)
			.split(/[:.Z+-]/)
			.map(Number);

		if (hours > 23 || minutes > 59 || seconds > 59) throw error;

		ms = Date.parse(value);
	}

	if (Number.isNaN(ms)) throw error;

	return ms;
}

/** Throws SearchChatsError with a message for the model */
export function parseSearchChatsParams(raw: Record<string, unknown>): SearchChatsParams {
	const byConvIds = stringList(
		raw.by_conv_ids,
		'by_conv_ids',
		SEARCH_CHATS_MAX_IDS,
		SEARCH_CHATS_ID_MAX_CHARS
	);
	const byMatches = stringList(
		raw.by_matches,
		'by_matches',
		SEARCH_CHATS_MAX_PATTERNS,
		SEARCH_CHATS_PATTERN_MAX_CHARS
	);
	const fromTimestamp = timestamp(raw.from_timestamp, 'from_timestamp');
	const toTimestamp = timestamp(raw.to_timestamp, 'to_timestamp');

	if (fromTimestamp !== undefined && toTimestamp !== undefined && toTimestamp <= fromTimestamp) {
		throw new SearchChatsError('to_timestamp must be after from_timestamp');
	}

	const defaultSelection = byMatches
		? SearchChatsMessageSelection.MATCHING
		: fromTimestamp !== undefined
			? SearchChatsMessageSelection.EARLIEST
			: SearchChatsMessageSelection.LATEST;
	const messageSelection = oneOf(
		raw.message_selection,
		'message_selection',
		Object.values(SearchChatsMessageSelection),
		defaultSelection
	);

	if (messageSelection === SearchChatsMessageSelection.MATCHING && !byMatches) {
		throw new SearchChatsError(
			`message_selection "${SearchChatsMessageSelection.MATCHING}" needs by_matches; use "${SearchChatsMessageSelection.LATEST}" or "${SearchChatsMessageSelection.EARLIEST}"`
		);
	}

	return {
		byConvIds,
		byMatches,
		fromTimestamp,
		includeCurrent: raw.include_current === true || raw.include_current === 'true',
		limitChats: integer(
			raw.limit_chats,
			'limit_chats',
			1,
			SEARCH_CHATS_LIMIT_CHATS_MAX,
			SEARCH_CHATS_LIMIT_CHATS_DEFAULT
		),
		limitMessages: integer(
			raw.limit_messages,
			'limit_messages',
			0,
			SEARCH_CHATS_LIMIT_MESSAGES_MAX,
			SEARCH_CHATS_LIMIT_MESSAGES_DEFAULT
		),
		maxMessageChars: integer(
			raw.max_message_chars,
			'max_message_chars',
			SEARCH_CHATS_MESSAGE_CHARS_MIN,
			SEARCH_CHATS_MESSAGE_CHARS_MAX,
			SEARCH_CHATS_MESSAGE_CHARS_DEFAULT
		),
		messageSelection,
		offsetChats: integer(raw.offset_chats, 'offset_chats', 0, Number.MAX_SAFE_INTEGER, 0),
		order: oneOf(
			raw.order_timestamp,
			'order_timestamp',
			Object.values(SearchChatsOrder),
			SearchChatsOrder.DESC
		),
		toTimestamp
	};
}

interface Matcher {
	/** Offset in `text` of the first of the searched words, -1 if none (only used to centre the excerpt) */
	locate(text: string): number;
}

/** The words of a pattern: `%` and `_` are only wildcards in the old LIKE syntax, the search is by words now */
export function patternWords(pattern: string): string {
	return pattern.replace(/[%_]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function buildMatcher(patterns: string[]): Matcher {
	const words = patterns.flatMap((p) => patternWords(p).toLowerCase().split(' ')).filter(Boolean);

	return {
		locate: (text) => {
			const lower = text.toLowerCase();

			// lowercasing can change the length (e.g. U+0130), then offsets do not map back
			if (lower.length !== text.length) return -1;

			const at = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0);

			return at.length > 0 ? Math.min(...at) : -1;
		}
	};
}

/** User and assistant text on the visible branch, in chat order */
function visibleMessages(
	conv: DatabaseConversation,
	messages: DatabaseMessage[]
): DatabaseMessage[] {
	if (messages.length === 0) return [];

	return filterByLeafNodeId(messages, conv.currNode ?? '').filter(
		(m) =>
			(m.role === MessageRole.USER || m.role === MessageRole.ASSISTANT) &&
			!m.isSynthetic &&
			typeof m.content === 'string' &&
			m.content.trim() !== ''
	);
}

function formatDate(ms: number): string {
	const date = new Date(ms);

	return Number.isNaN(date.getTime()) ? 'unknown' : formatLocalIso(date);
}

function excerpt(text: string, maxChars: number, matchAt: number): string {
	if (text.length <= maxChars) return text;

	if (matchAt > maxChars * SEARCH_CHATS_EXCERPT_RECENTER_RATIO) {
		const lead = Math.floor(maxChars * SEARCH_CHATS_EXCERPT_LEAD_RATIO);
		const start = Math.max(0, Math.min(matchAt - lead, text.length - maxChars));
		const end = start + maxChars;
		const before = start > 0 ? SEARCH_CHATS_ELLIPSIS : '';
		const after = end < text.length ? `${SEARCH_CHATS_ELLIPSIS}[+${text.length - end} chars]` : '';

		return `${before}${sliceText(text, start, end)}${after}`;
	}

	return `${sliceText(text, 0, maxChars)}${SEARCH_CHATS_ELLIPSIS}[+${text.length - maxChars} chars]`;
}

interface ChatHit {
	conv: DatabaseConversation;
	/** Visible messages of the whole chat, positions are counted on these */
	messages: DatabaseMessage[];
	/** Visible messages inside the time window (all of them without one) */
	inRange: DatabaseMessage[];
	titleMatched: boolean;
	matched: DatabaseMessage[];
}

function formatMessage(
	message: DatabaseMessage,
	position: number,
	params: SearchChatsParams,
	matcher: Matcher | null
): string {
	const text = message.content.trim();
	const matchAt = matcher ? matcher.locate(text) : -1;
	const body = excerpt(text, params.maxMessageChars, matchAt).replace(/\n+/g, '\n  ');
	const files = (message.extra ?? []).map((e) => e.name).filter(Boolean);
	// names are user data, quote them so they cannot pass as result structure
	const attachments =
		files.length > 0 ? ` [attachments: ${files.map((f) => JSON.stringify(f)).join(', ')}]` : '';

	return `#${position} ${message.role}${SEARCH_CHATS_FIELD_SEPARATOR}${formatDate(message.timestamp)}: ${body}${attachments}`;
}

interface ChatBlock {
	head: string[];
	/** Formatted messages, in chat order */
	messages: string[];
	/** On a cut, keep the last messages (latest / matching) instead of the first */
	keepTail: boolean;
}

const blockText = ({ head, messages }: ChatBlock) => [...head, ...messages].join('\n');

/** Fit a chat block into `room` chars by dropping whole messages from the less wanted end */
function cutChat(block: ChatBlock, room: number): string {
	const ordered = block.keepTail ? [...block.messages].reverse() : block.messages;
	const kept: string[] = [];
	const head = block.head.join('\n');

	let size = head.length + 1 + SEARCH_CHATS_CUT_NOTICE.length;

	for (const line of ordered) {
		if (size + 1 + line.length > room) break;

		kept.push(line);
		size += 1 + line.length;
	}

	if (block.keepTail) kept.reverse();

	const lines = block.keepTail
		? [head, SEARCH_CHATS_CUT_NOTICE, ...kept]
		: [head, ...kept, SEARCH_CHATS_CUT_NOTICE];
	const text = lines.join('\n');

	// even the head does not fit (very long title)
	if (text.length > room) {
		return `${sliceText(text, 0, Math.max(0, room - SEARCH_CHATS_CUT_NOTICE.length))}${SEARCH_CHATS_CUT_NOTICE}`;
	}

	return text;
}

function formatChat(
	hit: ChatHit,
	index: number,
	params: SearchChatsParams,
	matcher: Matcher | null,
	timed: boolean
): ChatBlock {
	const { conv, inRange, matched, messages, titleMatched } = hit;
	const summary = [`conv_id: ${conv.id}`, `updated ${formatDate(conv.lastModified)}`];
	// titles are user data, JSON quoting escapes quotes and newlines
	const title = JSON.stringify(conv.name ?? '');

	if (params.limitMessages === 0) {
		return {
			head: [
				`- ${title}${SEARCH_CHATS_FIELD_SEPARATOR}${summary.join(SEARCH_CHATS_FIELD_SEPARATOR)}`
			],
			keepTail: false,
			messages: []
		};
	}

	const counts = timed
		? `${messages.length} messages, ${inRange.length} in the time range`
		: `${messages.length} messages`;
	const lines = [
		`## Chat ${index}: ${title}`,
		[...summary, counts].join(SEARCH_CHATS_FIELD_SEPARATOR)
	];
	const n = params.limitMessages;

	let picked: DatabaseMessage[];

	if (params.messageSelection === SearchChatsMessageSelection.MATCHING && matched.length > 0) {
		const where = [titleMatched ? 'title' : '', `${matched.length} message(s)`]
			.filter(Boolean)
			.join(', ');

		picked = matched.slice(-n);
		lines.push(`matched in: ${where}${matched.length > n ? ` (showing the last ${n})` : ''}`);
	} else {
		if (params.messageSelection === SearchChatsMessageSelection.MATCHING) {
			lines.push('matched in: title only, showing the latest messages');
		}

		picked =
			params.messageSelection === SearchChatsMessageSelection.EARLIEST
				? inRange.slice(0, n)
				: inRange.slice(-n);
	}

	if (messages.length === 0) lines.push('(no messages)');

	const position = new Map(messages.map((m, i) => [m.id, i + 1]));

	return {
		head: lines,
		keepTail: params.messageSelection !== SearchChatsMessageSelection.EARLIEST,
		messages: picked.map((m) => formatMessage(m, position.get(m.id)!, params, matcher))
	};
}

function groupByConversation(messages: DatabaseMessage[]): Map<string, DatabaseMessage[]> {
	const groups = new Map<string, DatabaseMessage[]>();

	for (const m of messages) {
		const group = groups.get(m.convId);

		if (group) group.push(m);
		else groups.set(m.convId, [m]);
	}

	return groups;
}

function describeQuery(params: SearchChatsParams): string {
	const parts: string[] = [];

	if (params.byMatches) parts.push(`matching ${JSON.stringify(params.byMatches)}`);

	if (params.byConvIds) parts.push('by conv_id');

	if (params.fromTimestamp !== undefined) parts.push(`from ${formatDate(params.fromTimestamp)}`);

	if (params.toTimestamp !== undefined) parts.push(`before ${formatDate(params.toTimestamp)}`);

	return parts.join(' ');
}

interface FoundHits {
	/** Chats with a hit, message ids hit, chat ids hit by title, best score per chat */
	chats: Set<string>;
	messages: Set<string>;
	score: Map<string, number>;
	titles: Set<string>;
}

/** One store search per pattern (a chat matches if any pattern does), merged */
async function findHits(
	patterns: string[],
	convIds: string[] | null,
	range: SearchChatsTimeRange | undefined,
	loader: SearchChatsLoader
): Promise<FoundHits> {
	const lists = await Promise.all(patterns.map((p) => loader.find(patternWords(p), convIds, range)));
	const found: FoundHits = { chats: new Set(), messages: new Set(), score: new Map(), titles: new Set() };

	for (const hit of lists.flat()) {
		found.chats.add(hit.convId);
		found.score.set(hit.convId, Math.max(found.score.get(hit.convId) ?? 0, hit.score));

		if (hit.kind === 'chat') found.titles.add(hit.convId);
		else found.messages.add(hit.id);
	}

	return found;
}

/**
 * Run a search and render the result as text for the model.
 * `conversations` holds the candidates: all conversations, or only those of by_conv_ids.
 */
export async function searchChats(
	conversations: DatabaseConversation[],
	params: SearchChatsParams,
	loader: SearchChatsLoader,
	currentConversationId?: string
): Promise<string> {
	const { byConvIds, fromTimestamp, toTimestamp } = params;
	const timed = fromTimestamp !== undefined || toTimestamp !== undefined;
	const notes: string[] = [];

	let candidates = conversations;

	if (byConvIds) {
		const found = new Set(candidates.map((c) => c.id));
		const missing = byConvIds.filter((id) => !found.has(id));

		if (missing.length > 0) notes.push(`not found: ${missing.join(', ')}`);

		candidates = candidates.filter((c) => byConvIds.includes(c.id));
	}

	if (currentConversationId && !params.includeCurrent) {
		if (byConvIds?.includes(currentConversationId)) {
			notes.push(
				'the current chat is hidden (you already see it); set include_current=true to read it'
			);
		}

		candidates = candidates.filter((c) => c.id !== currentConversationId);
	}

	const matcher = params.byMatches ? buildMatcher(params.byMatches) : null;
	const isInRange = (m: DatabaseMessage) =>
		(fromTimestamp === undefined || m.timestamp >= fromTimestamp) &&
		(toTimestamp === undefined || m.timestamp < toTimestamp);
	const range = timed ? { from: fromTimestamp, to: toTimestamp } : undefined;
	const found = params.byMatches
		? await findHits(params.byMatches, byConvIds ? candidates.map((c) => c.id) : null, range, loader)
		: null;
	const toHit = (conv: DatabaseConversation, raw: DatabaseMessage[]): ChatHit => {
		const messages = visibleMessages(conv, raw);
		const inRange = timed ? messages.filter(isInRange) : messages;
		const matched = found ? inRange.filter((m) => found.messages.has(m.id)) : [];

		return { conv, inRange, matched, messages, titleMatched: !!found?.titles.has(conv.id) };
	};

	let hits: ChatHit[];

	if (found || timed) {
		// the word search already chose the chats (and their messages); only those are read, to build the visible branch
		const wanted = found ? candidates.filter((c) => found.chats.has(c.id)) : candidates;
		const ids = found || byConvIds ? wanted.map((c) => c.id) : null;
		const byConv = groupByConversation(ids?.length === 0 ? [] : await loader.messages(ids, range));

		hits = [];

		for (const conv of wanted) {
			const hit = toHit(conv, byConv.get(conv.id) ?? []);

			// with a time window, a chat needs visible messages inside it, a title match is not enough
			if (timed && hit.inRange.length === 0) continue;

			// a hit on an edited-away branch is not shown: the chat needs a visible match or a title match
			if (found && !hit.titleMatched && hit.matched.length === 0) continue;

			hits.push(hit);
		}
	} else {
		hits = candidates.map((conv) => toHit(conv, []));
	}

	const sign = params.order === SearchChatsOrder.ASC ? 1 : -1;

	// words: best match first (the store's ranking); otherwise by last activity
	if (found) hits.sort((a, b) => (found.score.get(b.conv.id) ?? 0) - (found.score.get(a.conv.id) ?? 0) || b.conv.lastModified - a.conv.lastModified);
	else hits.sort((a, b) => sign * (a.conv.lastModified - b.conv.lastModified));

	const total = hits.length;
	const page = hits.slice(params.offsetChats, params.offsetChats + params.limitChats);

	// plain listing or reading: only the chats on this page need their messages
	if (!matcher && !timed && params.limitMessages > 0 && page.length > 0) {
		const byConv = groupByConversation(await loader.messages(page.map((h) => h.conv.id)));

		page.forEach((hit, i) => (page[i] = toHit(hit.conv, byConv.get(hit.conv.id) ?? [])));
	}

	const orderLabel = found ? 'best match first' : params.order === SearchChatsOrder.ASC ? 'oldest first' : 'newest first';
	const showing =
		page.length === 0
			? `showing none of ${total}`
			: `showing ${params.offsetChats + 1}-${params.offsetChats + page.length} of ${total}`;
	const header = [
		`${`${total} chat(s) ${describeQuery(params)}`.trim()} (${orderLabel}, ${showing})`,
		...notes
	].join('\n');
	const headerSeparator = '\n\n';
	const separator = params.limitMessages === 0 ? '\n' : '\n\n';
	const moreNote = (hidden: number, nextOffset: number) =>
		`[${hidden} more chat(s) on this page not shown: use offset_chats=${nextOffset}, or lower limit_messages]`;
	// room for the note in its longest form: both numbers at their largest
	const noteRoom =
		separator.length + moreNote(page.length, params.offsetChats + page.length).length;
	const blocks: string[] = [];

	let size = header.length;

	for (const [i, hit] of page.entries()) {
		const block = formatChat(hit, params.offsetChats + i + 1, params, matcher, timed);
		const text = blockText(block);
		const gap = blocks.length === 0 ? headerSeparator.length : separator.length;
		const isLast = i === page.length - 1;
		const limit = SEARCH_CHATS_OUTPUT_MAX_CHARS - (isLast ? 0 : noteRoom);

		if (size + gap + text.length > limit) {
			// always show at least part of the first chat
			if (blocks.length === 0) blocks.push(cutChat(block, limit - size - gap));

			break;
		}

		blocks.push(text);
		size += gap + text.length;
	}

	if (blocks.length < page.length) {
		blocks.push(moreNote(page.length - blocks.length, params.offsetChats + blocks.length));
	}

	return blocks.length > 0 ? `${header}${headerSeparator}${blocks.join(separator)}` : header;
}
