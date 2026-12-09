/**
 * "Next to drop": what the NEXT compaction would fold into its summary, so a person is not surprised when old messages and big tool
 * results are gone from the prompt. It uses the cut the real compaction uses (`compactionCut` over the list the model reads), so it names
 * exactly what that compaction would summarize. Names and sizes only: an item carries the text so the store can count it, and the tab
 * never shows it.
 */
import { MessageRole, MessageType } from '#lib/enums/index.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import { compactionCut } from '#lib/utils/compaction.ts';
import { messageText } from '#lib/utils/message-text.ts';

export interface DropItem {
	id: string;
	images: number;
	kind: 'message' | 'answer' | 'tool';
	/** "Your message", "Answer", or the tool's name for a tool result. */
	name: string;
	/** For counting only: never shown. */
	text: string;
	/** When it was written (ms). */
	when: number;
}

export interface Selection {
	items: DropItem[];
}

export interface DropDescription {
	/** The largest tool results, biggest first (at most BIGGEST_SHOWN). */
	biggest: Array<{ id: string; name: string; tokens: number; when: number }>;
	count: number;
	exact: boolean;
	/** The first messages that go, oldest first (at most OLDEST_SHOWN). */
	oldest: Array<{ id: string; name: string; tokens: number; when: number }>;
	tokens: number;
}

export const OLDEST_SHOWN = 5;
export const BIGGEST_SHOWN = 5;

function isNamedCall(value: unknown): value is { function: { name: string }; id: string } {
	if (typeof value !== 'object' || value === null) return false;

	const call = value as { function?: { name?: unknown }; id?: unknown };

	return typeof call.id === 'string' && typeof call.function?.name === 'string';
}

/** The name of the tool that made each result: the assistant's tool calls say it, the result carries only the call's id. */
function toolNames(view: DatabaseMessage[]): Map<string, string> {
	const names = new Map<string, string>();

	for (const m of view) {
		if (m.role !== MessageRole.ASSISTANT || !m.toolCalls) continue;

		try {
			const calls: unknown = JSON.parse(m.toolCalls);

			if (!Array.isArray(calls)) continue;

			for (const call of calls) if (isNamedCall(call)) names.set(call.id, call.function.name);
		} catch {
			/* a call list that is not json has no names */
		}
	}

	return names;
}

/** What the next compaction would fold, from the list the model reads (`sliceAtLastCompaction`), or null when there is nothing to fold. */
export function selectNextToDrop(view: DatabaseMessage[], preserve: number): Selection | null {
	const cut = compactionCut(view, preserve);

	if (cut === null) return null;

	const names = toolNames(view);
	const items: DropItem[] = [];

	for (const m of view.slice(0, cut)) {
		if (m.role === MessageRole.SYSTEM || m.type === MessageType.ROOT || m.type === MessageType.COMPACTION) continue;

		const { images, text } = messageText(m);
		const tool = m.role === MessageRole.TOOL;

		items.push({
			id: m.id,
			images,
			kind: tool ? 'tool' : m.role === MessageRole.ASSISTANT ? 'answer' : 'message',
			name: tool ? (m.toolCallId ? names.get(m.toolCallId) : undefined) ?? 'Tool result' : m.role === MessageRole.ASSISTANT ? 'Answer' : 'Your message',
			text,
			when: m.timestamp
		});
	}

	return items.length > 0 ? { items } : null;
}

/** The numbers for the screen, from the counted tokens of each item (same order as `items`). */
export function describeDrop(items: DropItem[], tokens: number[], exact: boolean): DropDescription {
	const sized = items.map((item, i) => ({ item, tokens: tokens[i] ?? 0 }));
	const row = ({ item, tokens: t }: (typeof sized)[number]) => ({ id: item.id, name: item.name, tokens: t, when: item.when });

	return {
		biggest: sized
			.filter((s) => s.item.kind === 'tool')
			.sort((a, b) => b.tokens - a.tokens)
			.slice(0, BIGGEST_SHOWN)
			.map(row),
		count: items.length,
		exact,
		oldest: sized.slice(0, OLDEST_SHOWN).map(row),
		tokens: sized.reduce((n, s) => n + s.tokens, 0)
	};
}
