import { beforeEach, describe, expect, it, vi } from 'vitest';

const toastError = vi.fn();
const getConversation = vi.fn();
const applied = vi.fn();
const projectsStoreMock = { error: null as string | null, refresh: vi.fn(() => Promise.resolve()) };

vi.mock('svelte-sonner', () => ({ toast: { error: toastError, success: vi.fn() } }));
vi.mock('#lib/services/chat-folder.ts', () => ({ forgetChatFolder: vi.fn() }));
vi.mock('#lib/services/database.service.ts', () => ({ DatabaseService: { getConversation } }));
vi.mock('#lib/services/learning-memory.ts', () => ({ refreshChatMemory: vi.fn(() => Promise.resolve()) }));
vi.mock('#lib/stores/projects.svelte.ts', () => ({ projectsStore: projectsStoreMock }));
vi.mock('#lib/stores/conversations/index.svelte.ts', () => ({
	conversationsStore: { activeConversation: { id: 'c1' }, applyConversationUpdate: applied, loadConversations: vi.fn(() => Promise.resolve()) }
}));

const { STALE_AFTER_CHANGE, syncAfterProjectChange } = await import('#lib/services/project-sync.ts');
const { replyingWords } = await import('#lib/utils/replying-guard.ts');

describe('syncAfterProjectChange', () => {
	beforeEach(() => {
		toastError.mockClear();
		applied.mockClear();
		getConversation.mockReset();
		projectsStoreMock.error = null;
	});

	it('reads the open chat again once more when the first read fails, and says nothing when the second works', async () => {
		getConversation.mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce({ cwd: undefined, workspaceId: 'w' });
		expect(await syncAfterProjectChange(['c1'])).toBeNull();
		expect(applied).toHaveBeenCalledWith('c1', { cwd: undefined, workspaceId: 'w' });
		expect(toastError).not.toHaveBeenCalled();
	});

	it('says so, visibly, when the open chat cannot be read again (the old working folder would otherwise stay)', async () => {
		getConversation.mockRejectedValue(new Error('down'));
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		expect(await syncAfterProjectChange(['c1'])).toBe(STALE_AFTER_CHANGE);
		expect(toastError).toHaveBeenCalledWith(STALE_AFTER_CHANGE);
		expect(applied).not.toHaveBeenCalled();
	});

	it('says so when the projects list could not be read', async () => {
		getConversation.mockResolvedValue({ cwd: undefined, workspaceId: 'w' });
		projectsStoreMock.error = "Can't reach the chat store.";
		expect(await syncAfterProjectChange(['c1'])).toBe("Can't reach the chat store.");
		expect(toastError).toHaveBeenCalled();
	});
});

describe('replyingWords (one rule for move, leave, delete and remove folder)', () => {
	it('blocks when any chat of the project is replying, and names the action', () => {
		expect(replyingWords(['b'], ['a', 'b'], 'project', 'Remove the folder')).toBe('A chat in this project is replying. Remove the folder when the reply is finished.');
		expect(replyingWords(['a'], ['a'], 'chat', 'Move it')).toBe('This chat is replying. Move it when the reply is finished.');
	});

	it('lets it through when none is replying', () => {
		expect(replyingWords(['x'], ['a', 'b'], 'project', 'Remove the folder')).toBeNull();
	});
});

describe('every action that changes a chat or its folders asks the replying rule first', () => {
	it.each(['projects/ProjectFolders.svelte', 'projects/ProjectPickerDialog.svelte', 'projects/ProjectPage.svelte', 'navigation/ConversationActions.svelte'])('%s', async (file) => {
		const { readFileSync } = await import('node:fs');
		const text = readFileSync(new URL(`../../src/lib/components/app/${file}`, import.meta.url), 'utf8');

		expect(text).toContain('replyingWords(');
	});
});
