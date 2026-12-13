// The built-in default principles: sent as the system message while the person's own System Message setting is empty,
// never added to their own, and shown truthfully in Settings. The text itself comes from the store (one source).
import { MessageRole } from '#lib/enums/index.ts';
import { EXPLAIN_INSTRUCTIONS } from '#lib/explain/instructions.ts';
import { withLearningNotes } from '#lib/services/chat.service.ts';
import { defaultPrinciplesText, ensureLearningMemory } from '#lib/services/learning-memory.ts';
import type { ApiChatMessageData } from '#lib/types/index.ts';
import { principlesLine } from '#lib/utils/default-principles.ts';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const DEFAULT = 'Think about the whole. Widen your thinking, never your permissions: ask before anything that deletes.';
const chat = [{ content: 'rename Answer to Reply', role: MessageRole.USER }] as ApiChatMessageData[];
const mine = [{ content: 'Answer in French.', role: MessageRole.SYSTEM }, ...chat] as ApiChatMessageData[];

beforeAll(async () => {
	vi.stubGlobal('fetch', async (url: string) => {
		const body = url.endsWith('/api/defaults') ? { principles: DEFAULT } : url.endsWith('/api/memory') ? { text: '' } : {};

		return new Response(JSON.stringify(body), { status: 200 });
	});
	await ensureLearningMemory();
});

describe('default principles in a request', () => {
	it('are read from the store, not written into the UI', () => {
		expect(defaultPrinciplesText()).toBe(DEFAULT);
	});
	it('are the system message when the person wrote none', () => {
		const out = withLearningNotes(chat, '', '');

		expect(out[0].role).toBe(MessageRole.SYSTEM);
		// the principles, then what the model is told about interactive drawings (C-320)
		expect(out[0].content).toBe(`${DEFAULT}\n\n${EXPLAIN_INSTRUCTIONS}`);
		expect(chat).toHaveLength(1);
		expect(withLearningNotes(out, '', '')).toBe(out);
	});
	it('are also used when the chat holds an empty system message (a run or task chat root)', () => {
		const out = withLearningNotes([{ content: '', role: MessageRole.SYSTEM }, ...chat] as ApiChatMessageData[], '', '');

		expect(String(out[0].content)).toContain(DEFAULT);
		expect(out).toHaveLength(2);
	});
	it('are NOT added when the person wrote their own: only theirs is sent', () => {
		const out = withLearningNotes(mine, '', '');

		expect(out[0].content).toBe('Answer in French.');
		expect(JSON.stringify(out)).not.toContain('permissions');
	});
	it('keep the other notes with their own message, without the default', () => {
		const out = withLearningNotes(mine, '', 'Connected: notes');

		expect(out[0].content).toBe('Connected: notes\n\nAnswer in French.');
	});
	it('go in once when a request is rebuilt from its own output', () => {
		const once = withLearningNotes([{ content: '', role: MessageRole.SYSTEM }, ...chat] as ApiChatMessageData[], '', '');

		expect(withLearningNotes(once, '', '')).toBe(once);
	});
});

describe('what Settings shows', () => {
	it('says the default is in use while the field is empty, with no reset button', () => {
		const shown = principlesLine('', DEFAULT);

		expect(shown.text).toMatch(/^Default: Think about the whole/);
		expect(shown.text).toContain('used until you write your own');
		expect(shown.canReset).toBe(false);
	});
	it('offers "Use the default" once the person wrote their own', () => {
		expect(principlesLine('Answer in French.', DEFAULT).canReset).toBe(true);
		expect(principlesLine('   ', DEFAULT).canReset).toBe(false);
	});
	it('shows nothing when the store has no default (an older store)', () => {
		expect(principlesLine('', '')).toEqual({ canReset: false, text: '' });
	});
});
