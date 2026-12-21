// What a folder's row does to a chat is done to the chat it was asked in (C-497 S3 fix): the question remembers its chat and project, a different chat on screen when the answer comes means
// nothing is done and the person is told, and a looked-up home folder that comes back after a chat switch changes nothing.
import type { RootRow } from '#lib/services/chat-roots.service.ts';
import { chatStore } from '#lib/stores/chat/index.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { toolsStore } from '#lib/stores/tools.svelte.ts';
import { RootActions } from '#lib/utils/files-root-actions.svelte.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROW: RootRow = { access: 'ask', attached: true, isCwd: false, key: 'a1b2c3d4e5f60718', label: 'Papers', own: false, path: '~/Papers', status: 'ok' };

let chat: string | null = 'c1';
let posts: string[] = [];
let reloads = 0;

const open = (id: string, workspaceId = 'w1') => {
	conversationsStore.activeConversation = { currNode: null, id, lastModified: 1, name: id, workspaceId };
};

function make(): RootActions {
	return new RootActions(
		() => chat,
		async () => void reloads++
	);
}

beforeEach(() => {
	chat = 'c1';
	posts = [];
	reloads = 0;
	open('c1');
	vi.spyOn(toolsStore, 'resolveServerHome').mockResolvedValue('/Users/me');
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: string, init?: { method?: string; body?: string }) => {
			const url = new URL(input);

			if (url.pathname === '/api/ui-token') return new Response(JSON.stringify({ token: 't' }));

			if (url.pathname === '/api/workspaces/one')
				return new Response(JSON.stringify({ chats: [{ id: 'c1', lastModified: 1, name: 'a' }, { id: 'c2', lastModified: 1, name: 'b' }], created: 1, folders: [], id: 'w1', name: 'School', project: true, visible: true }));

			if (url.pathname === '/api/workspaces/with-folder') return new Response(JSON.stringify({ projects: [] }));

			if (init?.method === 'POST' && url.pathname.startsWith('/api/workspaces/')) {
				posts.push(url.pathname);

				return new Response(JSON.stringify({ label: 'Papers', path: '/Users/me/Papers', reset: [] }));
			}

			return new Response(JSON.stringify({ items: [] }));
		})
	);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	conversationsStore.activeConversation = null;
	Reflect.deleteProperty(window, 'desktop');
});

describe('the question remembers the chat it was asked in', () => {
	it('take-off: the answer after a chat switch does nothing and says so', async () => {
		const actions = make();

		await actions.askRemove(ROW);
		expect(actions.pending?.kind).toBe('remove');
		chat = 'c2'; // another chat of the SAME project came on screen
		open('c2');
		await actions.confirm();
		expect(posts).toEqual([]);
		expect(actions.pending).toBeNull();
		expect(actions.note?.text).toContain('The chat changed');
	});

	it('take-off: a chat moved to another project meanwhile does nothing either', async () => {
		const actions = make();

		await actions.askRemove(ROW);
		open('c1', 'w2');
		await actions.confirm();
		expect(posts).toEqual([]);
		expect(actions.note?.bad).toBe(true);
	});

	it('take-off: with the same chat it still detaches the real path', async () => {
		const actions = make();

		await actions.askRemove(ROW);
		await actions.confirm();
		expect(posts).toEqual(['/api/workspaces/detach']);
	});

	it('add a folder: the answer after a chat switch does nothing and says so', async () => {
		Object.defineProperty(window, 'desktop', { configurable: true, value: { pickFolder: async () => '/Users/me/New' } });

		const actions = make();

		await actions.pick();
		expect(actions.pending?.kind).toBe('attach');
		chat = 'c2';
		open('c2');
		await actions.confirm();
		expect(posts).toEqual([]);
		expect(actions.note?.text).toContain('The chat changed');
	});

	it('add a folder: a chat switch while the picker is open asks nothing', async () => {
		Object.defineProperty(window, 'desktop', {
			configurable: true,
			value: {
				pickFolder: async () => {
					chat = 'c2';
					open('c2');

					return '/Users/me/New';
				}
			}
		});

		const actions = make();

		await actions.pick();
		expect(actions.pending).toBeNull();
	});

	it('make working: a home folder that is found after a chat switch changes no chat and says so', async () => {
		const setCwd = vi.spyOn(conversationsStore.preferences, 'setCwd').mockResolvedValue(undefined);
		const record = vi.spyOn(chatStore, 'recordCwdChange').mockResolvedValue(undefined);

		let release: (home: string) => void = () => {};

		vi.spyOn(toolsStore, 'resolveServerHome').mockReturnValue(new Promise<string>((resolve) => (release = resolve)));

		const actions = make();
		const run = actions.makeWorking(ROW);

		chat = 'c2';
		open('c2');
		release('/Users/me');
		await run;
		expect(setCwd).not.toHaveBeenCalled();
		expect(record).not.toHaveBeenCalled();
		expect(actions.note?.text).toContain('The chat changed');
	});

	it('make working: with the same chat it sets the real path', async () => {
		const setCwd = vi.spyOn(conversationsStore.preferences, 'setCwd').mockResolvedValue(undefined);

		vi.spyOn(chatStore, 'recordCwdChange').mockResolvedValue(undefined);
		await make().makeWorking(ROW);
		expect(setCwd).toHaveBeenCalledWith('/Users/me/Papers');
	});

	it('reset forgets the question, the refusal line and the note', async () => {
		const actions = make();

		await actions.askRemove(ROW);
		actions.note = { bad: false, text: 'x' };
		actions.reset();
		expect([actions.pending, actions.error, actions.note]).toEqual([null, '', null]);
	});

	it('with the tools off (home folder unknown) the message says so, and nothing is changed', async () => {
		vi.spyOn(toolsStore, 'resolveServerHome').mockResolvedValue(null);

		const setCwd = vi.spyOn(conversationsStore.preferences, 'setCwd').mockResolvedValue(undefined);
		const actions = make();

		await actions.makeWorking(ROW);
		expect(setCwd).not.toHaveBeenCalled();
		expect(actions.note?.text).toContain('tools turned on');
		await actions.askRemove(ROW);
		expect(actions.pending).toBeNull();
		expect(actions.note?.text).toContain('tools turned on');
	});

	it('no folder can be added or taken off in the workspace every scheduled run shares (me), nor with no workspace', () => {
		Object.defineProperty(window, 'desktop', { configurable: true, value: { pickFolder: async () => null } });
		open('c1', 'me');
		expect(make().canAdd).toBe(false);
		expect(make().canTakeOff).toBe(false);
		open('c1', 'w1');
		expect(make().canAdd).toBe(true);
		expect(make().canTakeOff).toBe(true);
	});
});
