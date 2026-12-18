import { ToolCallType } from '#lib/enums/agentic.enums.ts';
import { JsonSchemaType } from '#lib/enums/mcp.enums.ts';
import {
	BuiltInTool,
	SearchChatsMessageSelection,
	SearchChatsOrder,
	ToolSource
} from '#lib/enums/tools.enums.ts';
import type { OpenAIToolDefinition } from '#lib/types/index.ts';

export const SEARCH_CHATS_TOOL_NAME = BuiltInTool.BROWSER_SEARCH_CHATS;

/** Key of the tool in the disabled tools lists, same format as toolsStore.toolKey */
export const SEARCH_CHATS_TOOL_KEY = `${ToolSource.BROWSER}:${SEARCH_CHATS_TOOL_NAME}`;

export const SEARCH_CHATS_OUTPUT_MAX_CHARS = 8192;

export const SEARCH_CHATS_LIMIT_CHATS_DEFAULT = 10;
export const SEARCH_CHATS_LIMIT_CHATS_MAX = 1000;

export const SEARCH_CHATS_LIMIT_MESSAGES_DEFAULT = 5;
export const SEARCH_CHATS_LIMIT_MESSAGES_MAX = 100;

export const SEARCH_CHATS_MESSAGE_CHARS_DEFAULT = 600;
export const SEARCH_CHATS_MESSAGE_CHARS_MIN = 50;
export const SEARCH_CHATS_MESSAGE_CHARS_MAX = 4000;

export const SEARCH_CHATS_MAX_PATTERNS = 10;
export const SEARCH_CHATS_MAX_IDS = 100;

/** Matching cost grows with pattern length times text length, and runs on the main thread */
export const SEARCH_CHATS_PATTERN_MAX_CHARS = 200;
export const SEARCH_CHATS_ID_MAX_CHARS = 200;

/** A match past this share of the excerpt length moves the excerpt window to the match */
export const SEARCH_CHATS_EXCERPT_RECENTER_RATIO = 0.6;

/** Share of the excerpt shown before the match when the window is moved */
export const SEARCH_CHATS_EXCERPT_LEAD_RATIO = 1 / 3;

export const SEARCH_CHATS_ELLIPSIS = '...';

export const SEARCH_CHATS_FIELD_SEPARATOR = ' | ';

export const SEARCH_CHATS_CUT_NOTICE =
	'[messages cut to fit: lower limit_messages or max_message_chars]';

/** `2026-11-10`, read as local midnight */
export const SEARCH_CHATS_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** `2026-11-10T14:30`, optional seconds, fraction and offset; local time without an offset */
export const SEARCH_CHATS_DATE_TIME_REGEX =
	/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/;

/**
 * How to use search_chats, with the examples. It is not in the tool definition (the definition is sent with every
 * request): every error from the tool carries it instead.
 */
export const SEARCH_CHATS_HELP = `How to use search_chats (read-only; the current chat is hidden, you already see it):
Returns chats, each with messages from what the user saw: user and assistant text only (tool output is skipped), numbered #1..#N in chat order. Dates are in the user's local time.
- List chats: limit_messages=0 gives one line per chat (title, conv_id, date); raise limit_chats and page with offset_chats.
- Find chats: by_matches=["paris", "eiffel tower"] searches titles and messages by words (any case; plurals and endings match; filler words like "what did we" are ignored). Each entry needs all its words in one message, or in the title; a chat matches if any entry does. Chats come best match first. Use a few distinctive words, not a whole sentence. Do not use % or _ wildcards.
- Read chats: by_conv_ids=["<conv_id>"] with message_selection "latest" (default) or "earliest".
- Time range: from_timestamp (inclusive) and to_timestamp (exclusive), ISO 8601 like 2026-11-10 or 2026-11-10T14:30, local time. Only messages in the range are searched and shown, and only chats with messages in it are returned. With from_timestamp, message_selection defaults to "earliest".
Example, "what was my last question in the chat about paris?": by_matches=["paris"], message_selection="latest", limit_messages=4, then answer from the last user message.
Example, "what did we talk about yesterday?": from_timestamp=<yesterday's date>, to_timestamp=<today's date>, limit_messages=2.`;

const DESCRIPTION = `Find and read the user's other saved chats (read-only; the current chat is hidden). Returns chats with their user and assistant messages, in local time. Filter with by_matches (words, best match first), by_conv_ids, or from_timestamp / to_timestamp (ISO 8601); limit_messages=0 lists chats only. A wrong call returns an error with the full usage and examples.`;

export function buildSearchChatsToolDefinition(): OpenAIToolDefinition {
	return {
		function: {
			description: DESCRIPTION,
			name: SEARCH_CHATS_TOOL_NAME,
			parameters: {
				properties: {
					by_conv_ids: {
						description: 'Only these chats',
						items: { type: JsonSchemaType.STRING },
						type: JsonSchemaType.ARRAY
					},
					by_matches: {
						description: `Words to find in titles and message text; any entry may match, max ${SEARCH_CHATS_PATTERN_MAX_CHARS} chars each`,
						items: { type: JsonSchemaType.STRING },
						type: JsonSchemaType.ARRAY
					},
					from_timestamp: {
						description: 'Only messages at or after this time, ISO 8601, local time',
						type: JsonSchemaType.STRING
					},
					include_current: {
						description: 'Also the current chat, default false',
						type: JsonSchemaType.BOOLEAN
					},
					limit_chats: {
						description: `Max chats, default ${SEARCH_CHATS_LIMIT_CHATS_DEFAULT}`,
						type: JsonSchemaType.NUMBER
					},
					limit_messages: {
						description: `Messages per chat, default ${SEARCH_CHATS_LIMIT_MESSAGES_DEFAULT}; 0 lists chats only`,
						type: JsonSchemaType.NUMBER
					},
					max_message_chars: {
						description: `Characters per message, default ${SEARCH_CHATS_MESSAGE_CHARS_DEFAULT}`,
						type: JsonSchemaType.NUMBER
					},
					message_selection: {
						description: 'Which messages per chat (the default follows the filters)',
						enum: Object.values(SearchChatsMessageSelection),
						type: JsonSchemaType.STRING
					},
					offset_chats: {
						description: 'Skip this many chats',
						type: JsonSchemaType.NUMBER
					},
					order_timestamp: {
						description: 'Order by last activity, default newest first',
						enum: Object.values(SearchChatsOrder),
						type: JsonSchemaType.STRING
					},
					to_timestamp: {
						description: 'Only messages before this time (exclusive)',
						type: JsonSchemaType.STRING
					}
				},
				type: JsonSchemaType.OBJECT
			}
		},
		type: ToolCallType.FUNCTION
	};
}
