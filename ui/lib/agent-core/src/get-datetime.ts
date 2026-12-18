/** The `get_datetime` tool: its definition and the text it answers with. The app answers with its own clock; margin-cli with `--date` or the clock. */
import { JsonSchemaType, BuiltInTool, ToolCallType } from './enums.js';
import { formatLocalIso } from './format-local-iso.js';
import type { OpenAIToolDefinition } from './types.js';

export const GET_DATETIME_TOOL_NAME = BuiltInTool.BROWSER_GET_DATETIME;

export function buildGetDatetimeToolDefinition(): OpenAIToolDefinition {
	return {
		function: {
			description: 'Returns the current local date and time in ISO 8601 format, with the IANA time zone name',
			name: GET_DATETIME_TOOL_NAME,
			parameters: {
				properties: {},
				required: [],
				type: JsonSchemaType.OBJECT
			}
		},
		type: ToolCallType.FUNCTION
	};
}

/** What the tool answers: the `result` field keeps the shape the `get_datetime` renderer already reads. */
export function datetimeToolContent(now: Date, timeZone: string): string {
	return JSON.stringify({ result: formatLocalIso(now), timezone: timeZone });
}
