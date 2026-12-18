/**
 * The notebook tools: the whole chat is written down as it goes (store/src/chatstore/notebook.py), one page per
 * turn, with an index. The model looks back by reading the index, searching, and opening only the pages it needs,
 * so what fell out of the context window (after a compaction, or a long run) is never lost.
 */
import { ToolCallType } from '#lib/enums/agentic.enums.ts';
import { JsonSchemaType } from '#lib/enums/mcp.enums.ts';
import type { DatabaseMessage, OpenAIToolDefinition } from '#lib/types/index.ts';

export const NOTEBOOK_TOOLS = ['notebook_index', 'notebook_search', 'notebook_read', 'notebook_resume'] as const;

export type NotebookToolName = (typeof NOTEBOOK_TOOLS)[number];

export interface NotebookMessage {
	id: string;
	role: string;
	content: string;
	reasoning?: string;
	toolCalls?: string;
	toolCallId?: string;
	timestamp: number;
	synthetic?: boolean;
}

/** What the notebook keeps of a stored message (the store skips ones it already has). */
export function toNotebookMessages(messages: DatabaseMessage[]): NotebookMessage[] {
	return messages
		.filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'tool')
		.map((m) => ({
			content: m.content ?? '',
			id: m.id,
			reasoning: m.reasoningContent ?? m.thinking ?? undefined,
			role: m.role,
			synthetic: m.isSynthetic === true || undefined,
			timestamp: m.timestamp,
			toolCallId: m.toolCallId ?? undefined,
			toolCalls: m.toolCalls ?? undefined
		}));
}

export function toNotebookRequest(tool: NotebookToolName, args: Record<string, unknown>, conv: string): { query: string } | { error: string } {
	const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

	if (tool === 'notebook_index') return { query: `conv=${encodeURIComponent(conv)}&what=index` };

	if (tool === 'notebook_resume') return { query: `conv=${encodeURIComponent(conv)}&what=resume` };

	if (tool === 'notebook_search') {
		const q = text(args.query);

		return q ? { query: `conv=${encodeURIComponent(conv)}&what=search&q=${encodeURIComponent(q)}` } : { error: 'notebook_search needs query: the words to look for.' };
	}

	const page = text(args.page);

	return /^\d+$/.test(page) ? { query: `conv=${encodeURIComponent(conv)}&what=page&page=${page}` } : { error: 'notebook_read needs page: a page number from notebook_index or notebook_search.' };
}

export function formatNotebookReply(tool: NotebookToolName, reply: Record<string, unknown>): string {
	if (tool === 'notebook_index') return typeof reply.index === 'string' && reply.index.trim() ? reply.index : 'The notebook is empty: nothing has been written down in this chat yet.';

	if (tool === 'notebook_resume') return typeof reply.resume === 'string' && reply.resume.trim() ? reply.resume : 'The notebook is empty: nothing has been written down in this chat yet.';

	if (tool === 'notebook_read') return typeof reply.page === 'string' ? reply.page : 'No such page.';

	const found = Array.isArray(reply.found) ? reply.found : [];

	if (found.length === 0) return 'No page matches those words. Try fewer or other words, or read the index.';

	return found.map((f) => (typeof f === 'object' && f !== null && 'page' in f ? `page ${String(f.page)}${'score' in f && Number(f.score) > 0 ? ` (score ${String(f.score)})` : ''}: ${'snippet' in f ? String(f.snippet) : ''}` : '')).join('\n');
}

function tool(name: NotebookToolName, description: string, properties: Record<string, object>, required: string[]): OpenAIToolDefinition {
	return {
		function: { description, name, parameters: { properties, required, type: JsonSchemaType.OBJECT } },
		type: ToolCallType.FUNCTION
	} as OpenAIToolDefinition;
}

export function buildNotebookToolDefinitions(): OpenAIToolDefinition[] {
	return [
		tool(
			'notebook_index',
			'Everything said and thought in this chat is written down in your notebook, one page per turn. This lists the pages (number, time, what the person asked, tools used). Use it to look back at anything that is no longer in front of you (after a compaction, or long ago in the chat) BEFORE saying you do not know or do not remember.',
			{},
			[]
		),
		tool('notebook_search', 'Find the notebook pages of this chat that best match some words (any case; plurals match; the person\'s own words count most). Returns up to 8 page numbers, best first, with a score and a short piece of text. Use a few distinctive words, not a whole sentence.', { query: { description: 'A few words to look for', type: JsonSchemaType.STRING } }, ['query']),
		tool('notebook_resume', 'After the chat was compacted or restarted, read this first to see where you were: the person\'s last requests, the tools used since, your last answer, open tasks and the last pages of the notebook.', {}, []),
		tool('notebook_read', 'Read one page of this chat\'s notebook in full: what the person said, your thinking, your answers, the tool calls and their results. Read only the pages you need.', { page: { description: 'The page number', type: JsonSchemaType.STRING } }, ['page'])
	];
}
