import {
	SSE_DATA_PREFIX,
	SSE_LINE_SEPARATOR,
	SSE_RECORD_SEPARATOR
} from '#lib/constants/index.ts';

/**
 * Splits a raw SSE byte buffer into complete records on the blank-line
 * boundary, returning the leftover partial record separately. Shared by the
 * record-based consumers (models.service).
 */
export function splitSseRecords(buffer: string): { records: string[]; rest: string } {
	const parts = buffer.split(SSE_RECORD_SEPARATOR);

	return { records: parts.slice(0, -1), rest: parts[parts.length - 1] ?? '' };
}

/**
 * Extracts the joined `data:` payload from one SSE record (the data lines
 * concatenated with a newline), or an empty string when the record carries
 * no data lines. Used by models.service to parse status envelopes.
 */
export function extractSseDataPayload(record: string): string {
	return record
		.split(SSE_LINE_SEPARATOR)
		.filter((line) => line.startsWith(SSE_DATA_PREFIX))
		.map((line) => line.slice(SSE_DATA_PREFIX.length).trim())
		.join(SSE_LINE_SEPARATOR);
}
