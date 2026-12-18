/* Moved to the agent core (ui/lib/agent-core); this path keeps every old import working. */
export {
	RECORD_VERSION,
	MAX_SUMMARY_CHARS,
	MAX_STUBBED_KEYS,
	MAX_KEY_CHARS,
	replacedHash,
	buildRecord,
	parseRecord,
	recordFor
} from '@margin/agent-core';
export type {
	CompactionRecord,
	MidRunRecord
} from '@margin/agent-core';
