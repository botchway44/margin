/* Conversation compaction constants */
import { CONVERSATION_ID_SEPARATOR } from './stream.constants';

const SUMMARY_PLACEHOLDER = '{{SUMMARY}}';

export const COMPACTION = {
	CONTEXT_TEMPLATE: `This conversation was compacted. Summary of the earlier exchange:\n\n${SUMMARY_PLACEHOLDER}`,
	// Steps a compaction keeps as written: a user message, or an assistant
	// message with its tool results.
	DEFAULT_PRESERVED_STEPS: 5,
	// Size cap on the steps kept as written. Ten steps can be most of the window
	// (one answer or one attached PDF can be thousands of tokens), so a compaction
	// keeps as many of the last steps as fit in this many tokens, up to the step count.
	DEFAULT_PRESERVED_TOKENS: 3000,
	// Rough sizes for the cap: real counts come from the server, this only decides what to keep.
	CHARS_PER_TOKEN: 3.5,
	TOKENS_PER_IMAGE: 1000,
	DEFAULT_PROMPT:
		'Summarize this conversation so it can seamlessly continue in a fresh context. Write dense prose addressed to the assistant that will resume. Include, in this order: (1) the goal, and how the user wants things done or explained, in their own words where possible; (2) what has been covered so far, keeping names, terms and key numbers specific; (3) what the user said they understood or did not understand; (4) the current state, including any code, files or exercises, and exactly where the conversation stopped; (5) what the user asked for next. Aim for 300 to 500 words. Return ONLY the summary, nothing else.',
	// Why the model stops once its output limit cut the answer.
	FINISH_CUT: 'length',
	// Server stream sessions are matched by exact id or by the id::* prefix,
	// so a prefixed identity keeps the summary stream inside the visibility
	// kick and byte-offset resume machinery while the reload probe for the
	// bare conversation id can never reattach it as a chat turn.
	STREAM_ID_PREFIX: `compact${CONVERSATION_ID_SEPARATOR}`,
	SUMMARY_PLACEHOLDER
} as const;
