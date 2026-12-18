// The ToolExecutor seam: a tool that needs the page or the desktop app is refused by the shared code when the client gave no port.
import { describe, expect, it } from 'vitest';
import { needFor, refusalText, ToolRegistry, type ToolExecutor, type ToolOutput } from '../src/index.js';

function tool(name: string, extra: Partial<ToolExecutor> = {}): ToolExecutor & { calls: number } {
	const made = {
		calls: 0,
		definition: null,
		execute: async (): Promise<ToolOutput> => {
			made.calls++;

			return { content: `ran ${name}`, isError: false };
		},
		group: 'memory' as const,
		name,
		needsDesktop: false,
		needsPage: false,
		...extra
	};

	return made;
}

describe('refusalText', () => {
	it('is the plan\'s exact sentence', () => {
		expect(refusalText('board_show', 'the page')).toBe(
			'Not available in margin-cli: board_show needs the page, which this headless run does not have. Answer from what you can read, or say you cannot.'
		);
	});

	it('names what each kind of tool would need, in the plan\'s words', () => {
		const need = (names: string[]) => names.map(needFor);

		expect(need(['board_show', 'board_hide', 'run_javascript'])).toEqual(['the page', 'the page', 'the page']);
		expect(need(['browser_show', 'browser_upload', 'computer_click', 'screen_shot'])).toEqual(['the desktop app', 'the desktop app', 'the desktop app', 'the desktop app']);
		expect(need(['write_file', 'edit_file', 'exec_shell_command', 'schedule_run', 'sandbox_run'])).toEqual(['approvals', 'approvals', 'approvals', 'approvals', 'approvals']);
		expect(need(['browser_open', 'read_media'])).toEqual(['the browser', 'the browser']);
		expect(need(['board_edit', 'board_remove'])).toEqual(['the board', 'the board']);
		expect(need(['gmail_read', 'sheets_update', 'mcp-1_echo'])).toEqual(['a connector', 'a connector', 'a connector']);
	});

	it('does not blame a missing need on a tool a headless run could run: tasks, notebook, files, web, search_chats say they were not switched on', () => {
		for (const name of ['task_add', 'task_list', 'notebook_read', 'read_file', 'grep_search', 'web_fetch', 'search_chats', 'get_datetime', 'output_read', 'nonsense']) {
			expect(needFor(name), name).toBe('a tool group this run did not switch on');
		}
	});
});

describe('ToolRegistry', () => {
	const ctx = { conversationId: 'c1', folder: '/work' };

	it('runs a registered tool with the call context and the client ports', async () => {
		const seen: { folder: string | null; page: boolean }[] = [];
		const read = tool('read_file', {
			execute: async (_args, c) => {
				seen.push({ folder: c.folder, page: c.page !== undefined });

				return { content: 'ok', isError: false };
			}
		});
		const registry = new ToolRegistry({ page: {} }).register(read);

		expect(await registry.run('read_file', {}, ctx)).toEqual({ content: 'ok', isError: false });
		expect(seen).toEqual([{ folder: '/work', page: true }]);
	});

	it('refuses a page tool with no page port, with the sentence, and never runs it', async () => {
		const show = tool('board_show', { group: 'board', needsPage: true });
		const registry = new ToolRegistry().register(show);
		const out = await registry.run('board_show', {}, ctx);

		expect(out).toEqual({ content: refusalText('board_show', 'the page'), isError: true });
		expect(show.calls).toBe(0);
	});

	it('refuses a desktop tool with no desktop port, and runs it when the port is given', async () => {
		const upload = tool('browser_upload', { group: 'browser-visible', needsDesktop: true });

		expect((await new ToolRegistry({ page: {} }).register(upload).run('browser_upload', {}, ctx)).isError).toBe(true);
		expect(upload.calls).toBe(0);
		expect(await new ToolRegistry({ desktop: {} }).register(upload).run('browser_upload', {}, ctx)).toEqual({ content: 'ran browser_upload', isError: false });
	});

	it('answers a tool nobody registered with a refusal that names the need', async () => {
		const out = await new ToolRegistry().run('computer_click', {}, ctx);

		expect(out).toEqual({ content: refusalText('computer_click', 'the desktop app'), isError: true });
	});

	it('a tool that needs both ports names the one that is missing', async () => {
		const both = tool('both', { needsDesktop: true, needsPage: true });
		const noPage = await new ToolRegistry({ desktop: {} }).register(both).run('both', {}, ctx);
		const noDesktop = await new ToolRegistry({ page: {} }).register(both).run('both', {}, ctx);
		const neither = await new ToolRegistry().register(both).run('both', {}, ctx);

		expect([noPage.content, noDesktop.content, neither.content]).toEqual([refusalText('both', 'the page'), refusalText('both', 'the desktop app'), refusalText('both', 'the page')]);
		expect(both.calls).toBe(0);
	});

	it('lists by name and by group, and refuses a name registered twice', () => {
		const registry = new ToolRegistry().registerAll([tool('a'), tool('b', { group: 'web' })]);

		expect(registry.names()).toEqual(['a', 'b']);
		expect(registry.byGroup('web').map((t) => t.name)).toEqual(['b']);
		expect(() => registry.register(tool('a'))).toThrow('registered twice');
	});

	it('keeps no state between two registries', () => {
		expect(new ToolRegistry().register(tool('a')).names()).toEqual(['a']);
		expect(new ToolRegistry().names()).toEqual([]);
	});
});
