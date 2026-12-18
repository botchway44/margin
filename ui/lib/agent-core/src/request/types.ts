/* The shapes of one model call: what goes in (the options) and what comes out (the body of `POST /v1/chat/completions`). */

import type {
	ApiChatCompletionToolCall,
	ApiChatMessageContentPart,
	ApiChatMessageData,
	OpenAIToolDefinition
} from '../types.js';

/** A tool as the body lists it. `parameters` may be left out (the harness's `ToolDefinition` does); the app's `OpenAIToolDefinition` fits as it is. */
export interface ChatBodyTool {
	type: OpenAIToolDefinition['type'];
	function: Omit<OpenAIToolDefinition['function'], 'parameters'> & {
		parameters?: OpenAIToolDefinition['function']['parameters'];
	};
}

/** One message of the body, with only the fields the model server reads. */
export interface ChatBodyMessage {
	content?: string | ApiChatMessageContentPart[];
	role: ApiChatMessageData['role'];
	tool_call_id?: string;
	tool_calls?: ApiChatCompletionToolCall[];
	reasoning_content?: string;
}

/**
 * Everything one call chooses besides its messages and tools. The names are the app's own (`SettingsChatServiceOptions`), so the app passes
 * its options object as it is; `apiOptionsFromSettings` makes one from the saved settings.
 */
export interface ChatBodyOptions {
	stream?: boolean;
	/** Required in router mode, left out otherwise. */
	model?: string;
	disableReasoningParsing?: boolean;
	excludeReasoningFromContext?: boolean;
	enableThinking?: boolean;
	reasoningEffort?: string;
	thinkingBudgetTokens?: number;
	temperature?: number;
	/** 0 or null mean no limit and go as -1. */
	max_tokens?: number | null;
	dynatemp_range?: number;
	dynatemp_exponent?: number;
	top_k?: number;
	top_p?: number;
	min_p?: number;
	xtc_probability?: number;
	xtc_threshold?: number;
	typ_p?: number;
	repeat_last_n?: number;
	repeat_penalty?: number;
	presence_penalty?: number;
	frequency_penalty?: number;
	dry_multiplier?: number;
	dry_base?: number;
	dry_allowed_length?: number;
	dry_penalty_last_n?: number;
	/** A `;` separated string (the settings keep it so) or the list. */
	samplers?: string | string[];
	backend_sampling?: boolean;
	timings_per_token?: boolean;
	continueFinalMessage?: boolean;
	/** The person's own JSON (text or an object): its fields are added last and win over every field above. */
	custom?: string | object;
}

/** The body of one model call. A field that is not set is not there (undefined is dropped by JSON). */
export interface ChatCompletionBody {
	messages: ChatBodyMessage[];
	return_progress?: boolean;
	sse_ping_interval?: number;
	stream?: boolean;
	tools?: ChatBodyTool[];
	model?: string;
	reasoning_format?: string;
	chat_template_kwargs?: { enable_thinking: boolean };
	reasoning_effort?: string;
	thinking_budget_tokens?: number;
	reasoning_control?: boolean;
	continue_final_message?: boolean;
	add_generation_prompt?: boolean;
	temperature?: number;
	max_tokens?: number;
	dynatemp_range?: number;
	dynatemp_exponent?: number;
	top_k?: number;
	top_p?: number;
	min_p?: number;
	xtc_probability?: number;
	xtc_threshold?: number;
	typ_p?: number;
	repeat_last_n?: number;
	repeat_penalty?: number;
	presence_penalty?: number;
	frequency_penalty?: number;
	dry_multiplier?: number;
	dry_base?: number;
	dry_allowed_length?: number;
	dry_penalty_last_n?: number;
	samplers?: string[];
	backend_sampling?: boolean;
	timings_per_token?: boolean;
}

/** The body of the cache warm-up request. */
export interface PreEncodeBody {
	messages: ChatBodyMessage[];
	n_predict: number;
	stream: boolean;
	tools?: ChatBodyTool[];
	model?: string;
}
