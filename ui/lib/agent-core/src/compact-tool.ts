/**
 * compact_context: the model asks for its own context to be compacted (C-469 W4). A small model sees the gauge (context-gauge.ts) fill up and can act
 * before the window does: this tool sets a flag on the run's compactor (`MidRunCompactor.requestCompaction`), and the next model call summarizes the
 * older part of the run, the same way the automatic compaction does. Nothing is lost: the chat keeps every message.
 */
import { JsonSchemaType, ToolCallType } from './enums.js';
import type { OpenAIToolDefinition } from './types.js';

export const COMPACT_TOOL = 'compact_context';

export function compactToolReply(): string {
	return 'Done: the older part of this run will be summarized before your next step. Carry on with the task.';
}

export function buildCompactToolDefinition(): OpenAIToolDefinition {
	return {
		function: {
			description:
				'Free space in the context window: summarizes the older part of this run. Use it when the context gauge shows the window is more than about 60% full, or before starting a big read.',
			name: COMPACT_TOOL,
			parameters: { properties: {}, type: JsonSchemaType.OBJECT }
		},
		type: ToolCallType.FUNCTION
	};
}
