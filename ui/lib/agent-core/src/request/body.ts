/* The body of one model call: the request's messages and tools plus every option, in the order the app has always written them
   (the order is part of the bytes the model server caches on, and the goldens pin it). */

import { ContentPartType, ReasoningFormat } from '../enums.js';
import type { ApiChatMessageContentPart, ApiChatMessageData } from '../types.js';
import type { ChatBodyMessage, ChatBodyOptions, ChatBodyTool, ChatCompletionBody, PreEncodeBody } from './types.js';

export interface BuildBodyInput {
	messages: readonly ApiChatMessageData[];
	options: ChatBodyOptions;
	tools?: readonly ChatBodyTool[];
	/** Told once per call when the person's own JSON cannot be read (it is then left out, the call goes on). */
	onCustomError?: (error: Error) => void;
}

function bodyMessage(
	message: ApiChatMessageData,
	withReasoning: boolean,
	content: ApiChatMessageData['content'] = message.content
): ChatBodyMessage {
	const mapped: ChatBodyMessage = {
		content,
		role: message.role,
		tool_call_id: message.tool_call_id,
		tool_calls: message.tool_calls
	};

	// the reasoning goes back from its own field
	if (withReasoning && message.reasoning_content) mapped.reasoning_content = message.reasoning_content;

	return mapped;
}

/** The person's own JSON, put over the body. Anything that is not an object is applied as `Object.assign` does (a string adds its letters), as it always was. */
function applyCustom(body: ChatCompletionBody, custom: string | object, onError?: (error: Error) => void): void {
	try {
		const parsed: object = typeof custom === 'string' ? JSON.parse(custom) : custom;

		Object.assign(body, parsed);
	} catch (error) {
		onError?.(error instanceof Error ? error : new Error(String(error)));
	}
}

/** The samplers go as a list: a `;` separated string is split, blanks dropped. */
function samplerList(samplers: string | string[]): string[] {
	return typeof samplers === 'string' ? samplers.split(';').filter((s: string) => s.trim()) : samplers;
}

/** The body for `messages` and `tools` under `options`. Nothing here reads a store: every choice comes in. */
export function buildChatBody(input: BuildBodyInput): ChatCompletionBody {
	const { options, tools } = input;
	const stream = options.stream;
	const body: ChatCompletionBody = {
		messages: input.messages.map((message) => bodyMessage(message, !options.excludeReasoningFromContext)),
		return_progress: stream ? true : undefined,
		sse_ping_interval: stream ? 1 : undefined,
		stream,
		tools: tools && tools.length > 0 ? [...tools] : undefined
	};

	if (options.model) body.model = options.model;

	body.reasoning_format = options.disableReasoningParsing ? ReasoningFormat.NONE : ReasoningFormat.AUTO;

	// an explicit choice injects the kwarg, otherwise it is omitted so the server default applies (--reasoning flag or chat template)
	if (options.enableThinking !== undefined) {
		body.chat_template_kwargs = { enable_thinking: options.enableThinking };
	}

	if (options.reasoningEffort) body.reasoning_effort = options.reasoningEffort;

	if (options.thinkingBudgetTokens !== undefined) body.thinking_budget_tokens = options.thinkingBudgetTokens;

	// arms the budget sampler so reasoning can be ended at runtime via the control endpoint
	body.reasoning_control = true;

	if (options.continueFinalMessage) {
		body.continue_final_message = true;
		body.add_generation_prompt = false;
	}

	if (options.temperature !== undefined) body.temperature = options.temperature;

	if (options.max_tokens !== undefined) {
		// 0 or null (set on purpose) mean no limit: -1
		body.max_tokens = options.max_tokens !== null && options.max_tokens !== 0 ? options.max_tokens : -1;
	}

	if (options.dynatemp_range !== undefined) body.dynatemp_range = options.dynatemp_range;

	if (options.dynatemp_exponent !== undefined) body.dynatemp_exponent = options.dynatemp_exponent;

	if (options.top_k !== undefined) body.top_k = options.top_k;

	if (options.top_p !== undefined) body.top_p = options.top_p;

	if (options.min_p !== undefined) body.min_p = options.min_p;

	if (options.xtc_probability !== undefined) body.xtc_probability = options.xtc_probability;

	if (options.xtc_threshold !== undefined) body.xtc_threshold = options.xtc_threshold;

	if (options.typ_p !== undefined) body.typ_p = options.typ_p;

	if (options.repeat_last_n !== undefined) body.repeat_last_n = options.repeat_last_n;

	if (options.repeat_penalty !== undefined) body.repeat_penalty = options.repeat_penalty;

	if (options.presence_penalty !== undefined) body.presence_penalty = options.presence_penalty;

	if (options.frequency_penalty !== undefined) body.frequency_penalty = options.frequency_penalty;

	if (options.dry_multiplier !== undefined) body.dry_multiplier = options.dry_multiplier;

	if (options.dry_base !== undefined) body.dry_base = options.dry_base;

	if (options.dry_allowed_length !== undefined) body.dry_allowed_length = options.dry_allowed_length;

	if (options.dry_penalty_last_n !== undefined) body.dry_penalty_last_n = options.dry_penalty_last_n;

	if (options.samplers !== undefined) body.samplers = samplerList(options.samplers);

	if (options.backend_sampling !== undefined) body.backend_sampling = options.backend_sampling;

	if (options.timings_per_token !== undefined) body.timings_per_token = options.timings_per_token;

	if (options.custom) applyCustom(body, options.custom, input.onCustomError);

	return body;
}

/**
 * The messages without their pictures, for a model that cannot see. A message left with one text part goes as that text.
 * Returns new messages: the ones passed in are not touched. `onSkip` is told once for every picture dropped.
 */
export function withoutImages(messages: readonly ApiChatMessageData[], onSkip?: () => void): ApiChatMessageData[] {
	return messages.map((message) => {
		const parts = message.content;

		if (!Array.isArray(parts)) return message;

		const kept = parts.filter((part) => {
			if (part.type !== ContentPartType.IMAGE_URL) return true;

			onSkip?.();

			return false;
		});
		const only = kept[0];

		// If only text remains and it's a single part, simplify to string
		if (kept.length === 1 && only.type === ContentPartType.TEXT && typeof only.text === 'string') {
			return { ...message, content: only.text };
		}

		return { ...message, content: kept };
	});
}

export interface PreEncodeInput {
	messages: readonly ApiChatMessageData[];
	model?: string | null;
	tools?: readonly ChatBodyTool[];
	/** True: the reasoning stays out of the warm-up (the field is dropped and `stripReasoning` cleans the text). */
	excludeReasoning?: boolean;
	/** The text without its reasoning block; used only with `excludeReasoning`. */
	stripReasoning?: (content: string | ApiChatMessageContentPart[]) => string | ApiChatMessageContentPart[];
}

/**
 * The body of the cache warm-up: the whole conversation with `n_predict: 0`, so the server reads the prompt and writes nothing. The tools the next
 * turn offers render ahead of the messages, so they go along to warm that very prefix.
 */
export function buildPreEncodeBody(input: PreEncodeInput): PreEncodeBody {
	const strip = input.excludeReasoning ? input.stripReasoning : undefined;
	const body: PreEncodeBody = {
		messages: input.messages.map((message) =>
			bodyMessage(
				message,
				!input.excludeReasoning,
				strip && message.content !== undefined ? strip(message.content) : message.content
			)
		),
		n_predict: 0,
		stream: false,
		tools: input.tools && input.tools.length > 0 ? [...input.tools] : undefined
	};

	if (input.model) body.model = input.model;

	return body;
}
