import { SETTINGS_KEYS } from './settings-keys.constants';
import { SettingsFieldType } from '#lib/enums/settings.enums.ts';
import type { SettingsEntry } from '#lib/types/index.ts';

/**
 * "This is my own Mac" (board C-422, docs/plans/local-access.md): the switches that open the model's browsers and shell to local things.
 *
 * ONE constant decides what an install that never saved a switch gets. The store has its twin, `OWN_MAC_DEFAULT` in
 * store/src/chatstore/local_access.py (a missing key means this value there too, a value that is not a boolean means off). The owner is the only
 * user of this build, so it is ON; a public release flips both lines (tests pin both).
 */
export const OWN_MAC_DEFAULT = true;

export const OWN_MAC_TEXT = {
	/** What giving the model a folder is for, and what these switches are not. */
	FILES:
		'To let the model read or change files on your Mac outside the opened folder, give it the folder: Margin asks, and "Always allow for this project" remembers it. These switches are not that: they let commands reach more of this Mac.',
	NOTE: 'This is my own Mac is on: the shell and browsers can reach local things.',
	NOTE_SETTINGS: 'Settings > Tools',
	SECTION: 'tools',
	TITLE: 'This is my own Mac',
	/** Above the group. It says what the switches give up, and what stays protected. */
	WARNING:
		"With these on, the shell's sandbox limits files only on a best-effort basis. Your approvals, file guard and Margin's own ports stay protected."
} as const;

/**
 * The switches the page shows, in order. Each is a key inside `Margin.config`, which the store reads on every command (never cached).
 * The browsers' switch (`ownMacBrowserLocal`, in the registry below) joins this list in Slice 2, when the browsers act on it: a switch that does nothing is not shown.
 */
export const OWN_MAC_SWITCHES: readonly { key: string; label: string; line: string }[] = [
	{
		key: SETTINGS_KEYS.OWN_MAC_SHELL_LOCAL,
		label: 'Let the shell reach local ports',
		line: 'Commands can talk to servers on this Mac.'
	},
	{
		key: SETTINGS_KEYS.OWN_MAC_SHELL_SOCKETS,
		label: 'Let the shell use local sockets',
		line: "Docker, tmux, ssh-agent. Docker can mount any folder, so the shell's file limits no longer hold."
	},
	{
		key: SETTINGS_KEYS.OWN_MAC_SHELL_LAUNCH,
		label: 'Let the shell start apps',
		line: 'open, launching apps. A started app runs outside the sandbox.'
	},
	{
		key: SETTINGS_KEYS.OWN_MAC_SHELL_APPLE_EVENTS,
		label: 'Let the shell control other apps',
		line: 'osascript and Apple Events. They can run commands outside the sandbox.'
	},
	{
		key: SETTINGS_KEYS.OWN_MAC_SHELL_LONG_RUNS,
		label: 'Let commands run longer and in parallel',
		line: 'Foreground up to an hour, background up to a day, 16 at a time. The model server picks up the other switches when it restarts.'
	}
];

/**
 * The six switches and the "seen the note" flag as registry entries: they give `SETTING_CONFIG_DEFAULT` its values (so a saved config always has them) and
 * are drawn by SettingsChatOwnMac.svelte, not as standalone fields.
 */
export const OWN_MAC_SETTINGS: SettingsEntry[] = [
	{
		defaultValue: OWN_MAC_DEFAULT,
		help: 'localhost, your local network and .local names. A web page still cannot reach them on its own.',
		key: SETTINGS_KEYS.OWN_MAC_BROWSER_LOCAL,
		label: 'Let the browsers open local addresses',
		standaloneField: false,
		type: SettingsFieldType.CHECKBOX
	},
	...OWN_MAC_SWITCHES.map(
		(entry): SettingsEntry => ({
			defaultValue: OWN_MAC_DEFAULT,
			help: entry.line,
			key: entry.key,
			label: entry.label,
			standaloneField: false,
			type: SettingsFieldType.CHECKBOX
		})
	),
	{
		defaultValue: false,
		help: 'Set once the note on Home about "This is my own Mac" was dismissed.',
		key: SETTINGS_KEYS.OWN_MAC_NOTE_SEEN,
		label: 'The note about "This is my own Mac" was seen',
		standaloneField: false,
		type: SettingsFieldType.CHECKBOX
	}
];
