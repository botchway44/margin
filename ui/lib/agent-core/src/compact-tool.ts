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
 * The tool respects the room left (C-480). The floor is half of the automatic point (at 70%: 35% of the window), never below the 35% the
 * compaction itself shrinks to (else it would be asked for and then find nothing to do). With automatic compaction Off the model's request is the
 * only compaction, so it is allowed from half the window. Under the floor the tool answers with the numbers and costs no summary.
 */
export const COMPACT_FLOOR_OF_AUTO = 0.5;
export const COMPACT_FLOOR_OFF = 0.5;
export const COMPACT_FLOOR_MIN = 0.35;

/** Where the tool starts to compact, in tokens. */
export function compactFloor(windowTokens: number, autoFraction: number | null): number {
	if (autoFraction === null) return Math.floor(windowTokens * COMPACT_FLOOR_OFF);

	return Math.floor(windowTokens * Math.max(COMPACT_FLOOR_MIN, autoFraction * COMPACT_FLOOR_OF_AUTO));
}

export interface CompactAnswer {
	/** True when the older part of the run should be summarized before the next step. */
	compact: boolean;
	reply: string;
}

/** The answer for a request now `size` big, in a window of `windowTokens` (null: unknown), with automatic compaction at `autoFraction` (null: Off). `size` null: not measured yet. */
export function compactAnswer(size: SizeNow | null, windowTokens: number | null, autoFraction: number | null): CompactAnswer {
	if (!windowTokens)
		return {
			compact: false,
			reply:
				'Nothing was compacted: the size of the context window is not known, so I cannot tell how much room is left. Carry on, and ask tools for a small part (a line range or a search).'
		};

	if (!size) return { compact: true, reply: compactToolReply() };

	const floor = compactFloor(windowTokens, autoFraction);

	if (size.tokens >= floor) return { compact: true, reply: compactToolReply() };

	const left = Math.max(0, windowTokens - size.tokens);
	const auto =
		autoFraction === null
			? 'automatic compaction is off'
			: `automatic compaction at ${thousands(Math.floor(windowTokens * autoFraction))}`;

	return {
		compact: false,
		reply: `No need yet: about ${thousands(size.tokens)} tokens used of ${thousands(windowTokens)} (${sizeSource(size)}), ${auto}, about ${thousands(left)} left. Carry on; call this only when the next step is clearly too big for the room left.`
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
			parameters: { properties: {}, type: JsonSchemaType.OBJECT }
		},
		type: ToolCallType.FUNCTION
	};
}
