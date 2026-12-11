import { ToolSource } from '#lib/enums/index.ts';
import type { ServerToolInfo } from '#lib/types/index.ts';
import { withFencedShell } from '#lib/utils/shell-tool.ts';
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
			properties: { command: {}, timeout: {} },
			required: ['command']
		});
		expect(shell.uses_cwd).toBe(true);
	});

	it('adds nothing in read-only mode or with no tools', () => {
		expect(withFencedShell([info('read_file', false)]).map((i) => i.tool)).toEqual(['read_file']);
		expect(withFencedShell([])).toEqual([]);
	});

	it('replaces a shell the model server still serves, so it is never the unfenced one', () => {
		const out = withFencedShell([
			info('write_file', true),
			{ ...info('exec_shell_command', true), display_name: 'UNFENCED' }
		]);

		expect(out.filter((i) => i.tool === 'exec_shell_command')).toHaveLength(1);
		expect(out.find((i) => i.tool === 'exec_shell_command')?.display_name).not.toBe('UNFENCED');
	});
});
