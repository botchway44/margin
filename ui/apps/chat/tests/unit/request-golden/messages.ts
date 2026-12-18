// Builders for the stored chat messages the goldens start from (shaped like the rows the chat store keeps: ids, parents, times fixed).
import { MessageRole, MessageType } from '#lib/enums/index.ts';
import type { DatabaseMessage } from '#lib/types/database.js';

const T0 = 1_760_000_000_000;

export interface ChatBuilder {
	assistant: (content: string, extra?: Partial<DatabaseMessage>) => DatabaseMessage;
	compaction: (summary: string, extra?: Partial<DatabaseMessage>) => DatabaseMessage;
	list: () => DatabaseMessage[];
	root: (system?: string) => DatabaseMessage;
	tool: (callId: string, content: string) => DatabaseMessage;
	user: (content: string, extra?: Partial<DatabaseMessage>) => DatabaseMessage;
}

/** A chain of messages: each one is the child of the one before it, one minute apart. */
export function chat(convId: string): ChatBuilder {
	const rows: DatabaseMessage[] = [];
	const add = (
		role: DatabaseMessage['role'],
		type: DatabaseMessage['type'],
		content: string,
		extra: Partial<DatabaseMessage> = {}
	): DatabaseMessage => {
		const previous = rows[rows.length - 1];
		const row: DatabaseMessage = {
			children: [],
			content,
			convId,
			extra: [],
			id: `${convId}-m${rows.length}`,
			parent: previous ? previous.id : null,
			role,
			timestamp: T0 + rows.length * 60_000,
			type,
			...extra
		};

		previous?.children.push(row.id);
		rows.push(row);

		return row;
	};

	return {
		assistant: (content, extra) => add(MessageRole.ASSISTANT, MessageType.TEXT, content, extra),
		compaction: (summary, extra) =>
			add(MessageRole.ASSISTANT, MessageType.COMPACTION, summary, extra),
		list: () => rows,
		root: (system = '') => add(MessageRole.SYSTEM, MessageType.ROOT, system),
		tool: (callId, content) =>
			add(MessageRole.TOOL, MessageType.TEXT, content, { toolCallId: callId }),
		user: (content, extra) => add(MessageRole.USER, MessageType.TEXT, content, extra)
	};
}

/** The `toolCalls` string an assistant row keeps. */
export function callsOf(...calls: { arguments: string; id: string; name: string }[]): string {
	return JSON.stringify(
		calls.map((c) => ({
			function: { arguments: c.arguments, name: c.name },
			id: c.id,
			type: 'function'
		}))
	);
}

/** A paragraph of `chars` characters or a bit more, made of numbered sentences (so a cut or a trim is easy to see in a golden). */
export function filler(topic: string, chars: number): string {
	let text = '';

	for (let n = 1; text.length < chars; n++)
		text += `Part ${n} of the ${topic} record: the figures were checked twice and the page numbers were written down. `;

	return text.trim();
}
