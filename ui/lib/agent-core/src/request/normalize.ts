/* The two stages of a request, in the order the app has always run them:
   normalize  the stored branch (or the caller's converted messages) to the request's messages: pin notes folded, empty system messages dropped,
              half-written tool calls dropped, the notes put in, a trailing run of assistants repaired;
   finalize   one model call: the messages shrunk to the window, pictures dropped for a model that cannot see, the body written.
   Nothing here reads a store or the page: every choice is an argument. */

import { withGauge } from '../context-gauge.js';
import { autoCompactFraction } from '../compaction-setting.js';
import { COMPACTION } from '../constants/compaction.js';
import { fitToContext } from '../context-fit.js';
import { MessageRole } from '../enums.js';
import { dropIncompleteToolCalls } from '../incomplete-tool-calls.js';
import { repairTrailingAssistants } from '../request-shape.js';
import type { ApiChatMessageData, CoreMessage } from '../types.js';
import { buildChatBody, withoutImages } from './body.js';
import { foldPinNotes } from './fold-pins.js';
import { type RequestNotes, withNotes } from './notes.js';
import type { SettingValue } from './options.js';
import { storedTextToApi } from './stored.js';
import type { ChatBodyOptions, ChatBodyTool, ChatCompletionBody } from './types.js';

/** The two saved keys that say whether the request is held to the window. */
export interface AutoCompactSettings {
	readonly compactionAuto?: SettingValue;
	readonly compactionAutoAt?: SettingValue;
}

/** What the model's window allows: its size in tokens (null when unknown: nothing is trimmed) and the settings that say whether the request is held to it. */
export interface WindowLimit {
	/** The auto-compact keys of the saved settings; the whole saved object fits (nothing else of it is read). */
	settings: AutoCompactSettings;
	windowTokens: number | null;
}

function withoutEmptySystem(messages: readonly ApiChatMessageData[]): ApiChatMessageData[] {
	return messages.filter((message) => {
		if (message.role !== MessageRole.SYSTEM) return true;

		const content = typeof message.content === 'string' ? message.content : '';

		return content.trim().length > 0;
	});
}

/**
 * The repairs every request gets, with or without the notes: empty system messages dropped, half-written tool calls dropped (a call cut off by Stop,
 * or one whose arguments do not parse: the server rejects the whole request on one), and a trailing run of assistants repaired (the server refuses a
 * request that ends in two). A request built once and carried on (a tool loop adds the model's calls as they came) goes through this before each send.
 */
export function repairForSend(messages: readonly ApiChatMessageData[]): ApiChatMessageData[] {
	const kept = withoutEmptySystem(messages);

	return repairTrailingAssistants(dropIncompleteToolCalls(kept));
}

/** Messages as the request carries them, from the caller's own conversion of its stored messages (the app converts attachments itself). */
export function finishRequestMessages(converted: readonly ApiChatMessageData[], notes: RequestNotes): ApiChatMessageData[] {
	const kept = withoutEmptySystem(converted);

	// the notes go in after the half-written calls are gone, and the trailing assistants are repaired last
	return repairTrailingAssistants(withNotes(dropIncompleteToolCalls(kept), notes));
}

export interface NormalizeRequestInput {
	/** The chat's current branch as stored, the new user message last. Messages with attachments are not read here: use `finishRequestMessages`. */
	branch: readonly CoreMessage[];
	notes: RequestNotes;
	/** When the chat's held pins block was last built, per chat (a time), or undefined when none is held. None: the pin notes stay in the messages. */
	pinsBuiltAt?: (conv: string) => number | undefined;
}

/** Stored branch to request messages. Throws for a message with attachments (the app converts those itself and calls `finishRequestMessages`). */
export function normalizeRequest(input: NormalizeRequestInput): ApiChatMessageData[] {
	// attachments (pictures, files, audio, tool-result media) need the caller's own conversion: say so, never send the text alone
	for (const message of input.branch) {
		if (message.extra && message.extra.length > 0) {
			throw new Error(
				`normalizeRequest reads text only: message ${message.id} carries ${message.extra.length} attachment(s). Convert it yourself and call finishRequestMessages.`
			);
		}
	}

	const folded = foldPinNotes(input.branch, input.pinsBuiltAt ?? (() => undefined));

	return finishRequestMessages(folded.map(storedTextToApi), input.notes);
}

/** The request shrunk to the window: the last line of defence, as a tool loop can outgrow the window between two compactions. Untouched when it fits, when the window is unknown or when auto-compact is Off. */
export function fitRequest(messages: ApiChatMessageData[], limit: WindowLimit): ApiChatMessageData[] {
	const { compactionAuto, compactionAutoAt } = limit.settings;

	if (autoCompactFraction({ compactionAuto, compactionAutoAt }) === null || !limit.windowTokens) return messages;

	return fitToContext(messages, Math.floor(limit.windowTokens * COMPACTION.REQUEST_LIMIT));
}

export interface FinalizeRequestInput extends WindowLimit {
	/** The run's messages so far (`normalizeRequest`'s, then everything the loop added). */
	messages: ApiChatMessageData[];
	options: ChatBodyOptions;
	tools?: readonly ChatBodyTool[];
	/** The share of the window where the run compacts by itself (null: Off), when the caller knows better than the saved settings (the CLI's --threshold). */
	autoFraction?: number | null;
	/** The chat this request belongs to (its own server count is used for the gauge). */
	conversationId?: string;
	/** False when the model has no vision: the pictures of the history stay out (`onSkippedImage` is told for each). Default true. */
	visionInput?: boolean;
	onSkippedImage?: () => void;
	onCustomError?: (error: Error) => void;
}

/** What the tool definitions add to a request, in tokens. */
export function toolDefinitionTokens(tools: readonly ChatBodyTool[] | undefined): number {
	return tools?.length ? Math.ceil(JSON.stringify(tools).length / COMPACTION.CHARS_PER_TOKEN) : 0;
}

/** One model call: the body of `POST /v1/chat/completions`. */
export function finalizeRequest(input: FinalizeRequestInput): ChatCompletionBody {
	const fitted = fitRequest(input.messages, input);
	const seen = input.visionInput === false ? withoutImages(fitted, input.onSkippedImage) : fitted;
	// the model is told how full its window is (context-gauge.ts): in this request only, never stored
	const gauged = withGauge(
		seen,
		input.windowTokens,
		toolDefinitionTokens(input.tools),
		input.autoFraction !== undefined
			? input.autoFraction
			: autoCompactFraction({ compactionAuto: input.settings.compactionAuto, compactionAutoAt: input.settings.compactionAutoAt }),
		input.conversationId
	);

	return buildChatBody({
		messages: gauged,
		onCustomError: input.onCustomError,
		options: input.options,
		tools: input.tools
	});
}
