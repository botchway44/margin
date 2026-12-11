import { ToolSource } from '#lib/enums/index.ts';
import type { ServerToolInfo } from '#lib/types/index.ts';
import { fencedShellActive, withFencedShell } from '#lib/utils/shell-tool.ts';
import { describe, expect, it } from 'vitest';

const info = (tool: string, write: boolean): ServerToolInfo => ({
	definition: { function: { name: tool, parameters: {} }, type: 'function' },
	display_name: tool,
	permissions: { write },
	tool,
	type: ToolSource.SERVER,
	uses_cwd: true
});

describe('withFencedShell', () => {
	it('adds the shell with the command and timeout arguments when the model server serves write tools', () => {
		const out = withFencedShell([info('read_file', false), info('write_file', true)]);
		const shell = out.find((i) => i.tool === 'exec_shell_command')!;

		expect(shell.definition.function.parameters).toMatchObject({
			properties: { background: { type: 'boolean' }, command: {}, timeout: {} },
			required: ['command']
		});
		expect(shell.uses_cwd).toBe(true);
	});

	it('adds nothing in read-only mode or with no tools', () => {
		expect(withFencedShell([info('read_file', false)]).map((i) => i.tool)).toEqual(['read_file']);
		expect(withFencedShell([])).toEqual([]);
	});

	it('is active when it adds the shell', () => {
		withFencedShell([info('write_file', true)]);
		expect(fencedShellActive()).toBe(true);
		withFencedShell([info('read_file', false)]);
		expect(fencedShellActive()).toBe(false);
	});

	it('leaves the shell the model server serves alone in a container runtime, and adds no host shell', () => {
		// TOOLS_RUNTIME=docker:*: llama-server keeps its own shell, which runs inside the container
		const served = [
			info('write_file', true),
			{ ...info('exec_shell_command', true), display_name: 'IN-CONTAINER' }
		];
		const out = withFencedShell(served);

		expect(out).toEqual(served);
		expect(fencedShellActive()).toBe(false);
	});
});

describe('the background task panel', () => {
	it('is available exactly when the app\'s fenced shell is offered', async () => {
		const { agenticMode } = await import('#lib/stores/agentic-mode.svelte.ts');
		const { backgroundTasksStore } = await import('#lib/stores/background-tasks.svelte.ts');
		const { vi } = await import('vitest');

		vi.spyOn(agenticMode, 'enabled', 'get').mockReturnValue(true);
		withFencedShell([info('write_file', true)]);
		expect(backgroundTasksStore.available).toBe(true);
		withFencedShell([info('read_file', false)]);
		expect(backgroundTasksStore.available).toBe(false);
		vi.restoreAllMocks();
	});
});
