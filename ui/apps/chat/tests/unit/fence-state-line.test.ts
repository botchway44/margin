// C-277: the line under "Approve tool calls" follows the shell the model has now, not a fixed claim.
import { SETTING_CONFIG_INFO, SETTINGS_KEYS } from '#lib/constants/index.ts';
import { ToolSource } from '#lib/enums/index.ts';
import { setFenceUnavailable } from '#lib/services/shell.service.ts';
import { fenceSettingsLine } from '#lib/utils/fence-words.ts';
import { fenceLineNow, settingHelp } from '#lib/utils/fence-state.ts';
import { withFencedShell } from '#lib/utils/shell-tool.ts';
import { beforeEach, describe, expect, it } from 'vitest';

const tool = (name: string) =>
	({
		definition: { function: { name, parameters: {} }, type: 'function' },
		display_name: name,
		permissions: { write: true },
		tool: name,
		type: ToolSource.SERVER,
		uses_cwd: true
	}) as const;

beforeEach(() => {
	setFenceUnavailable(false);
});

describe('the fence line under "Approve tool calls"', () => {
	it('says the shell is fenced when the app offers its own fenced shell', () => {
		withFencedShell([tool('write_file')]);

		expect(fenceLineNow()).toBe(fenceSettingsLine(true));
	});

	it('says it is not fenced when llama-server serves its own shell', () => {
		withFencedShell([tool('exec_shell_command')]);

		expect(fenceLineNow()).toBe(fenceSettingsLine(false));
	});

	it('says it is not fenced when the fence answered that it cannot run here', () => {
		withFencedShell([tool('write_file')]);
		setFenceUnavailable(true);

		expect(fenceLineNow()).toBe(fenceSettingsLine(false));
	});

	it('has no line when the model has no shell at all (read-only or no tools)', () => {
		withFencedShell([]);

		expect(fenceLineNow()).toBeNull();
	});

	it('is added to the help of "Approve tool calls" and to no other setting', () => {
		withFencedShell([tool('write_file')]);
		const base = SETTING_CONFIG_INFO[SETTINGS_KEYS.TOOL_APPROVAL];

		expect(settingHelp(SETTINGS_KEYS.TOOL_APPROVAL, base)).toBe(
			`${base} ${fenceSettingsLine(true)}`
		);
		expect(settingHelp(SETTINGS_KEYS.SANDBOX_MACHINE, 'other')).toBe('other');
	});

	it('the fixed help text no longer claims a fence by itself', () => {
		expect(SETTING_CONFIG_INFO[SETTINGS_KEYS.TOOL_APPROVAL]).not.toContain('inside a fence');
	});
});
