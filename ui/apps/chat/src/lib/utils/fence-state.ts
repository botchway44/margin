import { fenceSettingsLine } from './fence-words.ts';
import { fencedShellActive, servedShellActive } from './shell-tool.ts';
import { SETTINGS_KEYS } from '#lib/constants/settings-keys.constants.ts';
import { shellFenceUnavailable } from '#lib/services/shell.service.ts';

/**
 * The line about the shell's fence for the settings page, from the shell the model has NOW: the app's own fenced shell, a shell llama-server serves
 * itself or a fence that cannot run on this Mac (asks every time), or none (read-only and no-tools modes: no line).
 */
export function fenceLineNow(): string | null {
	if (servedShellActive()) return fenceSettingsLine(false);

	if (!fencedShellActive()) return null;

	return fenceSettingsLine(!shellFenceUnavailable());
}

/** The help text of a setting: "Approve tool calls" gets the live fence line after its fixed text. */
export function settingHelp(key: string, help: string | undefined): string | undefined {
	if (key !== SETTINGS_KEYS.TOOL_APPROVAL) return help;

	const line = fenceLineNow();

	return line ? `${help ?? ''} ${line}`.trim() : help;
}
