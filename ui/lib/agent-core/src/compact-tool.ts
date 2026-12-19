/**
 * compact_context: the model asks for its own context to be compacted (C-469 W4). A small model sees the gauge (context-gauge.ts) fill up and can act
 * before the window does: this tool sets a flag on the run's compactor (`MidRunCompactor.requestCompaction`), and the next model call summarizes the
 * older part of the run, the same way the automatic compaction does. Nothing is lost: the chat keeps every message. While there is room it
 * only answers with the numbers (C-480, `compactAnswer` below).
 */
import { sizeSource, thousands } from './context-gauge.js';
import { JsonSchemaType, ToolCallType } from './enums.js';
import type { SizeNow } from './server-size.js';
import type { OpenAIToolDefinition } from './types.js';

export const COMPACT_TOOL = 'compact_context';

/**
 * The tool respects the room left (C-480). The floor is half of the automatic point (at 70%: 35% of the window), never below `COMPACT_TARGET`, the
 * share of the window a requested compaction shrinks the run to (else it would be asked for and then find nothing to do). With automatic compaction
 * Off the model's request is the only compaction, so it is allowed from half the window. Under the floor the tool answers with the numbers and costs
 * no summary. The model may say how big its next step is (`planned_tokens`, its own computation): the floor then judges size plus that.
 */
export const COMPACT_TARGET = 0.35;
export const COMPACT_FLOOR_OF_AUTO = 0.5;
export const COMPACT_FLOOR_OFF = 0.5;
export const PLANNED_TOKENS = 'planned_tokens';

/** Where the tool starts to compact, in tokens. */
export function compactFloor(windowTokens: number, autoFraction: number | null): number {
	if (autoFraction === null) return Math.floor(windowTokens * COMPACT_FLOOR_OFF);

	return Math.floor(windowTokens * Math.max(COMPACT_TARGET, autoFraction * COMPACT_FLOOR_OF_AUTO));
}

export interface CompactAnswer {
	/** True when the older part of the run should be summarized before the next step. */
	compact: boolean;
	reply: string;
}

export interface CompactNumbers {
	/** What the model says its next step adds (planned_tokens), 0 when it did not say. */
	planned?: number;
	/** What the server keeps for the reply (max_tokens), so "left" does not count it. */
	reserve?: number;
	/** False when nothing older than the kept steps exists to summarize (the tool then says so). */
	cuttable?: boolean;
	/** The chat asking: its own server count is the one named. */
	convId?: string;
}

/** What the saved settings keep for the model's reply (`max_tokens`), 0 when it has no limit or is not set. */
export function replyReserve(settings: { max_tokens?: unknown }): number {
	const value = Number(settings.max_tokens);

	return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** The `planned_tokens` of a call's arguments: a positive whole number, else 0. */
export function plannedTokensOf(args: object): number {
	const value = Object.entries(args).find(([key]) => key === PLANNED_TOKENS)?.[1];

	return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** The answer for a request now `size` big, in a window of `windowTokens` (null: unknown), with automatic compaction at `autoFraction` (null: Off). `size` null: not measured yet. */
export function compactAnswer(
	size: SizeNow | null,
	windowTokens: number | null,
	autoFraction: number | null,
	numbers: CompactNumbers = {}
): CompactAnswer {
	if (!windowTokens)
		return {
			compact: false,
			reply:
				'Nothing was compacted: the size of the context window is not known, so I cannot tell how much room is left. Carry on, and read big things in parts (a line range or a search).'
		};

	if (!size) return { compact: true, reply: compactToolReply() };

	const planned = numbers.planned ?? 0;
	const reserve = numbers.reserve ?? 0;

	if (size.tokens + planned >= compactFloor(windowTokens, autoFraction)) {
		if (numbers.cuttable === false)
			return {
				compact: false,
				reply: `Nothing was compacted: there is nothing older to summarize (the run is its latest steps, about ${thousands(size.tokens)} tokens). Read big things in parts (a line range or a search).`
			};

		return { compact: true, reply: compactToolReply() };
	}

	const roomLeft = Math.max(0, windowTokens - size.tokens);

	if (reserve > roomLeft)
		return {
			compact: false,
			reply: `Nothing was compacted: the reply reserve (${thousands(reserve)} tokens) is larger than the room left (${thousands(roomLeft)} of ${thousands(windowTokens)}, ${sizeSource(size, numbers.convId ?? '')}), and summarizing older steps does not change that. Read big things in parts (a line range or a search).`
		};

	const left = roomLeft - reserve;
	const auto =
		autoFraction === null
			? 'automatic compaction is off'
			: `automatic compaction at ${thousands(Math.floor(windowTokens * autoFraction))}`;

	return {
		compact: false,
		reply: `No need yet: about ${thousands(size.tokens)} tokens used of ${thousands(windowTokens)} (${sizeSource(size, numbers.convId ?? '')}), ${auto}, about ${thousands(left)} left${numbers.reserve ? ' after the room kept for your reply' : ''}. Carry on. Read big things in parts (a line range or a search). If one step really needs more room than that, call this again with ${PLANNED_TOKENS} set to its size in tokens.`
	};
}

export function compactToolReply(): string {
	return 'Done: the older part of this run will be summarized before your next step. Carry on with the task.';
}

export function buildCompactToolDefinition(): OpenAIToolDefinition {
	return {
		function: {
			description:
				'Last resort to free space in the context window: summarizes the older part of this run, which costs about a minute. Use it rarely, only when the next step is clearly too big for the room left; prefer small tool requests. It does nothing while there is plenty of room.',
			name: COMPACT_TOOL,
			parameters: {
				properties: {
					[PLANNED_TOKENS]: {
						description: 'Optional: about how many tokens your next step will add (for example a file you are about to read).',
						type: JsonSchemaType.NUMBER
					}
				},
				type: JsonSchemaType.OBJECT
			}
		},
		type: ToolCallType.FUNCTION
	};
}
