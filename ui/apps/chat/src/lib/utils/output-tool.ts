/**
 * output_read: a long tool result (a web page, an email, a file, a job step) is saved whole by the store and the model gets its
 * head, its tail and `[full text: output_read id=...]`. This tool fetches any piece of the rest (store/src/chatstore/digest.py).
 * It is always on: the pointer is useless without it, and one tool for every source keeps the frozen tool list short.
 * The definition and the request live in the agent core (margin-cli offers the same tool).
 */
export {
	buildCompactToolDefinition,
	COMPACT_TOOL,
	compactToolReply,
	buildOutputToolDefinitions,
	formatOutputReply,
	OUTPUT_TOOLS,
	type OutputToolName,
	toOutputRequest
} from '@margin/agent-core';
