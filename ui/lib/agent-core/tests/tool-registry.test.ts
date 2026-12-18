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
		need: 'the page' as const,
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

	it('names what each kind of tool would need', () => {
		expect([needFor('write_file'), needFor('browser_open'), needFor('board_edit'), needFor('task_add'), needFor('schedule_run'), needFor('computer_click'), needFor('gmail_read')]).toEqual([
			'approvals',
			'the browser',
			'the board',
			'the board',
			'approvals',
			'computer control',
			'a connector'
		]);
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
		const show = tool('board_show', { group: 'board', need: 'the board', needsPage: true });
		const registry = new ToolRegistry().register(show);
		const out = await registry.run('board_show', {}, ctx);

		expect(out).toEqual({ content: refusalText('board_show', 'the board'), isError: true });
		expect(show.calls).toBe(0);
	});

	it('refuses a desktop tool with no desktop port, and runs it when the port is given', async () => {
		const upload = tool('browser_upload', { group: 'browser-visible', need: 'the desktop app', needsDesktop: true });

		expect((await new ToolRegistry({ page: {} }).register(upload).run('browser_upload', {}, ctx)).isError).toBe(true);
		expect(upload.calls).toBe(0);
		expect(await new ToolRegistry({ desktop: {} }).register(upload).run('browser_upload', {}, ctx)).toEqual({ content: 'ran browser_upload', isError: false });
	});

	it('answers a tool nobody registered with a refusal that names the need', async () => {
		const out = await new ToolRegistry().run('computer_click', {}, ctx);

		expect(out).toEqual({ content: refusalText('computer_click', 'computer control'), isError: true });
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
