/** Runs output_read (the rest of a long tool result) through the chat store (digest.py). The page token goes along: the text can be private (mail). The call itself is the agent core's, shared with margin-cli. */
import { storePorts } from './http-ports';
import { runOutputRead } from '@margin/agent-core';
import type { ToolExecutionResult } from '#lib/types/index.ts';

export function executeOutputTool(
	args: Record<string, unknown>,
	conversationId: string | null,
	signal?: AbortSignal
): Promise<ToolExecutionResult> {
	return runOutputRead(storePorts(), args, conversationId, signal);
}
