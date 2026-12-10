// Memory v2 slice 3a: the notes in a request are the person's own folder (me/) plus THAT chat's folder, never another
// chat's. They are fetched when a chat opens and held for it, so opening another chat swaps them in the next request.
import { MessageRole } from '#lib/enums/index.ts';
import type { ApiChatMessageData } from '#lib/types/index.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ME = 'ME-RULES: worked example first';
const A = {
	aliases: ['/old/d'],
	allowed: ['/d/me', '/d/chats/A', '/d/workspaces/w/notes.md'],
	chatDir: '/d/chats/A',
	dataDir: '/d',
	episodesDir: '/d/chats/A/episodes',
	folderText: 'FOLDER-OF-PROJECT-A',
	memoryDir: '/d/me',
	text: `${ME}\n\nMATHS-GRADE-6-FRACTIONS`
};
const B = {
	aliases: [],
	allowed: ['/d/me', '/d/chats/B'],
	chatDir: '/d/chats/B',
	dataDir: '/d',
	episodesDir: '/d/chats/B/episodes',
	folderText: 'FOLDER-OF-PROJECT-B',
	memoryDir: '/d/me',
	text: `${ME}\n\nWORKSPACE-B-NOTES THERMODYNAMICS-ENTROPY`
};
const MEONLY = { chatDir: null, dataDir: '/d', episodesDir: null, memoryDir: '/d/me', text: ME };
const chat = [{ content: 'explain this again', role: MessageRole.USER }] as ApiChatMessageData[];

let urls: string[] = [];

beforeEach(() => {
	urls = [];
	vi.resetModules();
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) => {
			urls.push(url);

			const body = url.includes('conv=A')
				? A
				: url.includes('conv=B')
					? B
					: url.includes('/api/memory')
						? MEONLY
						: {};

			return new Response(JSON.stringify(body), {
				headers: { 'content-type': 'application/json' },
				status: 200
			});
		})
	);
});

afterEach(() => vi.unstubAllGlobals());

describe('the notes budget', () => {
	it('tells the store how big the window is, so it can allow 12% of it', async () => {
		const { serverStore } = await import('#lib/stores/llama-server.svelte.ts');
		const m = await import('#lib/services/learning-memory.ts');

		vi.spyOn(serverStore, 'contextSize', 'get').mockReturnValue(32768);
		await m.ensureLearningMemory('A');

		expect(urls.find((u) => u.includes('conv=A'))).toContain('window=32768');
	});
});

describe('notes per chat', () => {
	it('two chats get different notes, and never a byte of the other', async () => {
		const m = await import('#lib/services/learning-memory.ts');

		await m.ensureLearningMemory('A');
		await m.ensureLearningMemory('B');

		expect(m.learningMemoryText('A')).toContain('MATHS-GRADE-6-FRACTIONS');
		expect(m.learningMemoryText('A')).not.toContain('THERMODYNAMICS');
		expect(m.learningMemoryText('B')).toContain('THERMODYNAMICS-ENTROPY');
		expect(m.learningMemoryText('B')).not.toContain('MATHS');
		expect(m.learningMemoryText('A')).toContain(ME);
		expect(m.learningMemoryText('B')).toContain(ME);
	});

	it('asks the store for the chat by id, once, and holds the text so every request has the same bytes', async () => {
		const m = await import('#lib/services/learning-memory.ts');

		await m.ensureLearningMemory('A');
		const first = m.learningMemoryText('A');

		await m.ensureLearningMemory('A');

		expect(urls.filter((u) => u.endsWith('/api/memory?conv=A'))).toHaveLength(1);
		expect(m.learningMemoryText('A')).toBe(first);
	});

	it('a chat that is not loaded gets only me/, never another chat', async () => {
		const m = await import('#lib/services/learning-memory.ts');

		await m.ensureLearningMemory();
		await m.ensureLearningMemory('A');

		expect(m.learningMemoryText('Z')).toBe(ME);
		expect(m.learningMemoryText()).toBe(ME);
	});

	it('a compaction or a new chat reads the chat folder again', async () => {
		const m = await import('#lib/services/learning-memory.ts');

		await m.ensureLearningMemory('A');
		await m.refreshChatMemory('A');

		expect(urls.filter((u) => u.endsWith('/api/memory?conv=A'))).toHaveLength(2);
	});

	it('keeps each chat folder: the chat folder and its episodes, and the shared me/ folder', async () => {
		const m = await import('#lib/services/learning-memory.ts');
		const { dataDir, episodesDir } = await import('#lib/utils/episodes-dir.ts');

		await m.ensureLearningMemory('A');
		await m.ensureLearningMemory('B');

		expect(m.learningChatDir('A')).toBe('/d/chats/A');
		expect(m.learningChatDir('B')).toBe('/d/chats/B');
		expect(m.learningMemoryDir('A')).toBe('/d/me');
		expect(episodesDir('A')).toBe('/d/chats/A/episodes');
		expect(episodesDir('B')).toBe('/d/chats/B/episodes');
		expect(dataDir()).toBe('/d');
	});

	it("keeps the store's list of what each chat may reach inside its folder (the page builds none)", async () => {
		const m = await import('#lib/services/learning-memory.ts');

		await m.ensureLearningMemory('A');
		await m.ensureLearningMemory('B');

		expect(m.learningPrivateScope('A')).toEqual({
			aliases: ['/old/d'],
			allowed: ['/d/me', '/d/chats/A', '/d/workspaces/w/notes.md']
		});
		expect(m.learningPrivateScope('B').allowed).toEqual(['/d/me', '/d/chats/B']);
		expect(m.learningPrivateScope('never-loaded')).toEqual({ aliases: [], allowed: [] });
	});

	it('switching chats replaces the notes in the next request', async () => {
		const m = await import('#lib/services/learning-memory.ts');
		const { withLearningNotes } = await import('#lib/services/chat.service.ts');

		await m.ensureLearningMemory('A');
		await m.ensureLearningMemory('B');

		const forA = JSON.stringify(withLearningNotes(chat, '', '', '', 'A'));
		const forB = JSON.stringify(withLearningNotes(chat, '', '', '', 'B'));

		expect(forA).toContain('MATHS-GRADE-6-FRACTIONS');
		expect(forA).not.toContain('THERMODYNAMICS');
		expect(forB).toContain('THERMODYNAMICS-ENTROPY');
		expect(forB).not.toContain('MATHS');
	});

	it("a request for a chat carries its own workspace's folder text and none of another's (byte check)", async () => {
		const m = await import('#lib/services/learning-memory.ts');
		const { withLearningNotes } = await import('#lib/services/chat.service.ts');

		await m.ensureLearningMemory('A');
		await m.ensureLearningMemory('B');

		const forA = JSON.stringify(withLearningNotes(chat, '', '', '', 'A'));
		const forB = JSON.stringify(withLearningNotes(chat, '', '', '', 'B'));

		expect(forA).toContain('FOLDER-OF-PROJECT-A');
		expect(forA).not.toContain('PROJECT-B');
		expect(forA).not.toContain('WORKSPACE-B-NOTES');
		expect(forB).toContain('FOLDER-OF-PROJECT-B');
		expect(forB).not.toContain('PROJECT-A');
	});
});
