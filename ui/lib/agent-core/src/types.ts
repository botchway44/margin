/* Shapes the agent core reads. The app's own types (stored messages, API payloads) are structurally wider and flow in
   unchanged; the pieces the app and the core share by name are defined once, here, and re-exported by the app. */

import type {
	AttachmentType,
	ContentPartType,
	FileTypeAudio,
	MessageRole,
	MessageType
} from './enums.js';

export type AudioInputFormat = FileTypeAudio.WAV | FileTypeAudio.MP3;

export interface ApiChatCompletionToolCallFunctionDelta {
	name?: string;
	arguments?: string;
}

export interface ApiChatCompletionToolCallDelta {
	index?: number;
	id?: string;
	type?: string;
	function?: ApiChatCompletionToolCallFunctionDelta;
}

export interface ApiChatCompletionToolCall extends ApiChatCompletionToolCallDelta {
	function?: ApiChatCompletionToolCallFunctionDelta & { arguments?: string };
}

export interface ApiChatMessageContentPart {
	type: ContentPartType;
	text?: string;
	image_url?: {
		url: string;
	};
	input_audio?: {
		data: string;
		format: AudioInputFormat;
	};
	input_video?: {
		data: string;
		format: 'mp4' | 'ogg' | 'auto';
	};
}

export interface ApiChatMessageData {
	role: `${MessageRole}`;
	/** Absent on an assistant message that only calls tools (the body then has no `content` field). */
	content?: string | ApiChatMessageContentPart[];
	reasoning_content?: string;
	tool_calls?: ApiChatCompletionToolCall[];
	tool_call_id?: string;
	timestamp?: number;
}

export interface OpenAIToolDefinition {
	type: 'function';
	function: {
		name: string;
		description?: string;
		parameters: Record<string, unknown>;
	};
}

/** What the core reads of the timings stamped on a message (the app's own type has more). */
export interface CoreTimings {
	cache_n?: number;
	predicted_n?: number;
	prompt_n?: number;
}

/** The part of an attachment the token estimate reads: a selection counts its words, comment and picture; a file its text; an image its picture. */
export interface CoreSelectionExtra {
	type: AttachmentType.SELECTION;
	name: string;
	quote?: string;
	comment: string;
	base64Url?: string;
}

export interface CoreOtherExtra {
	type: Exclude<AttachmentType, AttachmentType.SELECTION>;
	name: string;
	content?: string;
	base64Url?: string;
}

export type CoreExtra = CoreSelectionExtra | CoreOtherExtra;

/** A stored message as the core reads it. The app's `DatabaseMessage` has every one of these fields, so it passes as it is. */
export interface CoreMessage {
	id: string;
	convId: string;
	type: `${MessageType}`;
	timestamp: number;
	role: `${MessageRole}`;
	content: string;
	parent: string | null;
	thinking?: string;
	reasoningContent?: string;
	toolCalls?: string;
	toolCallId?: string;
	isSynthetic?: boolean;
	kept?: number;
	ledger?: string;
	manifest?: string;
	/** A pin change since the held pins block, told on the tail of this user message (its `pinSeen` is the list as it was). */
	pinDelta?: string;
	pinSeen?: string;
	children: string[];
	extra?: CoreExtra[];
	timings?: CoreTimings;
}

/** A stored conversation as the core reads it. */
export interface CoreConversation {
	id: string;
	name: string;
	lastModified: number;
	currNode: string | null;
}
