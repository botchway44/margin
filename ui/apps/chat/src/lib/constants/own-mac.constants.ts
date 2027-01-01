import { SETTINGS_KEYS } from './settings-keys.constants';
import { SettingsFieldType } from '#lib/enums/settings.enums.ts';
import type { SettingsEntry } from '#lib/types/index.ts';

/**
 * "This is my own Mac" (board C-422, docs/plans/local-access.md): the switches that open the model's browsers and shell to local things.
 *
 * ONE constant decides what an install that never saved a switch gets. The store has its twin, `OWN_MAC_DEFAULT` in
 * store/src/chatstore/local_access.py (a missing key means this value there too, a value that is not a boolean means off). It is OFF (C-510): a new
 * install, and an install that never saved a switch, gets none of them. A saved switch keeps its value (tests pin both lines).
 */
export const OWN_MAC_DEFAULT = false;

/** The seventh switch has a constant of its own and is OFF by default (the store has its twin, THIRD_PARTY_FRAMES_DEFAULT; a test keeps them in step): with it on, a public iframe in a local page runs where the local-reach key is. */
export const OWN_MAC_THIRD_PARTY_DEFAULT = false;

export const OWN_MAC_TEXT = {
	/** What giving the model a folder is for, and what these switches are not. */
	FILES:
		'To let the model read or change files on your Mac outside the opened folder, give it the folder: Margin asks, and "Always allow for this project" remembers it. These switches are not that: they let commands reach more of this Mac.',
	NOTE: "This is my own Mac is on: the shell and browsers can reach local things, and the shell's file limits are best-effort while sockets, apps or Apple Events are on.",
	NOTE_SETTINGS: 'Settings > Tools',
	/** The model server (llama-server) reads the switches only when it starts. */
	RESTART: 'The model server picks up a change when it restarts.',
	SECTION: 'tools',
	TITLE: 'This is my own Mac',
	/** The first line of the group: what these switches are and that they start off. */
	INTRO:
		"These switches are off until you turn them on. Turn one on only if you want the model to reach local things on this Mac. With the first one on, the model's web fetch can also read local addresses, Margin's own included, without asking, so a web page it reads could try to use that to read your chats.",
	/** Above the group. It says which switches give up the file limits (only sockets, apps and Apple Events do), and what stays protected. */
	WARNING:
		"Local sockets, starting apps and controlling other apps let a command run outside the sandbox: with any of those on, the shell's file limits are best-effort and it can do what you can do. Local ports and longer runs do not change the file limits. Margin's own ports stay closed."
} as const;

/**
 * The switches the page shows, in order. Each is a key inside `Margin.config`, which the store reads on every command (never cached).
 */
export const OWN_MAC_SWITCHES: readonly { key: string; label: string; line: string }[] = [
	{
		key: SETTINGS_KEYS.OWN_MAC_BROWSER_LOCAL,
		label: 'Let the browsers open local addresses',
		line: 'localhost, your local network and .local names. A web page still cannot reach them on its own.'
	},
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
		line: 'Foreground up to an hour, background up to a day, 16 at a time.'
	},
	{
		key: SETTINGS_KEYS.OWN_MAC_THIRD_PARTY_FRAMES,
		label: 'Let third-party frames load in local pages',
		line: 'Embedded ads, widgets and sign-in frames in local pages can then reach your local servers.'
	}
];

/**
 * The six switches and the "seen the note" flag as registry entries: they give `SETTING_CONFIG_DEFAULT` its values (so a saved config always has them) and
 * are drawn by SettingsChatOwnMac.svelte, not as standalone fields.
 */
export const OWN_MAC_SETTINGS: SettingsEntry[] = [
	...OWN_MAC_SWITCHES.map(
		(entry): SettingsEntry => ({
			defaultValue:
				entry.key === SETTINGS_KEYS.OWN_MAC_THIRD_PARTY_FRAMES
					? OWN_MAC_THIRD_PARTY_DEFAULT
					: OWN_MAC_DEFAULT,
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
