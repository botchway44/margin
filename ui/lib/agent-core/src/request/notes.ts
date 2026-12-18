/* The notes at the start of the system message. The app and the CLI each read their own sources (stores, the store's HTTP answers) and hand the
   texts in as `RequestNotes`; what goes in, in which order, and when the person's own system message wins is decided here, once. */

import { MessageRole } from '../enums.js';
import { joinNoteParts, type NoteInputs, type NotePart, promptNoteParts } from '../prompt-parts.js';
import type { ApiChatMessageData } from '../types.js';

/** How the job block in a run chat's first (system) message begins (the store writes it, jobparent.py): it is the store's note about the run, not the person's own system message. */
export const RUN_JOB_BLOCK_START = 'This chat is one run of a scheduled job.';

/** The texts of the notes for one chat, as the caller holds them (every one of them the same on every request of the chat, so the server's cache stays valid). */
export type RequestNotes = Omit<NoteInputs, 'ownSystem'>;

/** What of the first message decides who wrote the system message. */
export interface FirstMessage {
	content?: string | object;
	role?: string;
}

/**
 * True when the first message is the person's own system message (so the default principles stay out). A message that
 * already starts with the default is `withNotes`' own output, not theirs; a run chat's job note is the store's, so the
 * default principles still go first there.
 */
export function isOwnSystemMessage(first: FirstMessage | undefined, fallback: string): boolean {
	return (
		first?.role === MessageRole.SYSTEM &&
		typeof first.content === 'string' &&
		first.content.trim() !== '' &&
		!first.content.startsWith(fallback) &&
		!first.content.startsWith(RUN_JOB_BLOCK_START)
	);
}

/** The parts of the notes, for the chat whose first message is `first`. The request joins them and the Context tab counts them one by one. */
export function notePartsFor(first: FirstMessage | undefined, notes: RequestNotes): NotePart[] {
	// The person's own system message wins: the default goes in only while theirs is empty.
	return promptNoteParts({ ...notes, ownSystem: isOwnSystemMessage(first, notes.fallback) });
}

/**
 * Puts the notes at the start of the system message, or adds a system message when the list has none. The text is the same each time,
 * so the prompt start stays identical and the server's cache stays valid.
 */
export function withNotes(messages: ApiChatMessageData[], notes: RequestNotes): ApiChatMessageData[] {
	const first = messages[0];
	const text = joinNoteParts(notePartsFor(first, notes));

	if (!text) return messages;

	// A list can pass through here more than once (a request is rebuilt from its own output): the notes go in once.
	if (typeof first?.content === 'string' && first.content.startsWith(text)) return messages;

	if (first?.role === MessageRole.SYSTEM && typeof first.content === 'string') {
		return [{ ...first, content: `${text}\n\n${first.content}` }, ...messages.slice(1)];
	}

	return [{ content: text, role: MessageRole.SYSTEM }, ...messages];
}
