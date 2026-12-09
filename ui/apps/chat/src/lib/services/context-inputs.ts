/**
 * What the next request would send, gathered for the Context tab: the same parts the real request is built from
 * (`notePartsFor` in chat.service.ts, `sliceAtLastCompaction` for the messages, the chat's frozen tool list), grouped by
 * what they are. Reads only; it freezes nothing and calls no server. Counting them is services/token-count.ts.
 */
import { MessageRole, MessageType } from '#lib/enums/index.ts';
import { connectorNotesFor, notePartsFor } from '#lib/services/chat.service.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import { agenticStore } from '#lib/stores/agentic/index.svelte.ts';
import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
import type { DatabaseMessage, OpenAIToolDefinition } from '#lib/types/index.ts';
import { sliceAtLastCompaction } from '#lib/utils/compaction.ts';
import { COMPACTION } from '#lib/constants/compaction.constants.ts';
import type { PartKey } from '#lib/utils/context-breakdown.ts';
import { foldPinNotes, heldPinsBlock } from '#lib/services/pins.service.ts';
import { joinNoteParts, type NotePartKey } from '#lib/utils/prompt-parts.ts';

export interface InputPart {
	key: PartKey;
	/** Pictures in this part: a fixed size each, never exact. */
	images: number;
	/** The texts to count, each once. */
	texts: string[];
}

export interface ContextInputs {
	parts: InputPart[];
	/** The next request as the template sees it: one system message (notes + the person's own), then the chat's messages. */
	request: Array<{ content: string; role: string }>;
	tools: OpenAIToolDefinition[];
}

const NOTE_TO_PART: Record<NotePartKey, PartKey> = {
	folder: 'folder',
	jobs: 'accounts',
	memory: 'memory',
	pinned: 'pinned',
	principles: 'system',
	sources: 'accounts'
};

/** The text of a stored message as the request carries it: its words, its tool calls, the text of its attachments. */
export function messageText(message: DatabaseMessage): { images: number; text: string } {
	let text = `${message.content ?? ''}${message.role === 'user' && message.pinDelta ? `\n\n${message.pinDelta}` : ''}${message.toolCalls ? `\n${message.toolCalls}` : ''}`;
	let images = 0;

	for (const extra of message.extra ?? []) {
		if ('content' in extra && typeof extra.content === 'string') text += `\n${extra.content}`;
		else if ('base64Url' in extra) images += 1;
	}

	return { images, text };
}

export function collectContextInputs(convId: string, messages: readonly DatabaseMessage[]): ContextInputs {
	const view = foldPinNotes(sliceAtLastCompaction([...messages]));
	const isPrefix = (m: DatabaseMessage) => m.role === MessageRole.SYSTEM || m.type === MessageType.ROOT;
	// the request drops an empty system message, so its first message is the first one with words
	const first = view.find((m) => !(isPrefix(m) && !m.content.trim()));
	const [sources = '', jobs = ''] = connectorNotesFor(convId);
	const notes = notePartsFor(first, heldPinsBlock(convId), sources, jobs, convId);
	const bucket = new Map<PartKey, InputPart>();
	const add = (key: PartKey, text: string, images = 0) => {
		const part = bucket.get(key) ?? { images: 0, key, texts: [] };

		if (text) part.texts.push(text);

		part.images += images;
		bucket.set(key, part);
	};

	for (const note of notes) add(NOTE_TO_PART[note.key], note.text);

	const framePrefix = COMPACTION.CONTEXT_TEMPLATE.split(COMPACTION.SUMMARY_PLACEHOLDER)[0];

	for (const message of view) {
		const { images, text } = messageText(message);

		if (isPrefix(message)) add('system', text.trim());
		else if (message.type === MessageType.COMPACTION && text.startsWith(framePrefix)) add('summary', text, images);
		else add('messages', text, images);
	}

	const system = [joinNoteParts(notes), ...view.filter(isPrefix).map((m) => m.content.trim())].filter(Boolean).join('\n\n');
	const request = [
		...(system ? [{ content: system, role: 'system' }] : []),
		...view.filter((m) => !isPrefix(m)).map((m) => ({ content: messageText(m).text, role: m.role as string }))
	];
	const agentic = agenticStore.getConfig(settingsStore.config).enabled;

	return { parts: [...bucket.values()], request, tools: agentic ? toolsStore.listedFor(convId) : [] };
}
