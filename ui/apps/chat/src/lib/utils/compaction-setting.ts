/**
 * The auto-compact setting, in ONE place. Two saved keys make one setting: `compactionAuto` (the switch; the Settings
 * checkbox) and `compactionAutoAt` (how full the window is when it fires: 60, 70 or 80). The Context tab's picker
 * (60 / 70 / 80 % / Off) and the Settings page write these same two keys, and everything that compacts reads them here,
 * so there is no second copy. Off is the switch off; the remembered point stays for when it is switched on again.
 */
import { COMPACTION } from '#lib/constants/compaction.constants.ts';

export const AUTO_COMPACT_CHOICES = [60, 70, 80] as const;
export type AutoCompactChoice = (typeof AUTO_COMPACT_CHOICES)[number] | 'off';

export const AUTO_COMPACT_DEFAULT = Math.round(COMPACTION.AUTO_THRESHOLD * 100);

interface AutoCompactConfig {
	compactionAuto?: unknown;
	compactionAutoAt?: unknown;
}

function point(config: AutoCompactConfig): (typeof AUTO_COMPACT_CHOICES)[number] {
	const value = Number(config.compactionAutoAt);

	return AUTO_COMPACT_CHOICES.find((choice) => choice === value) ?? (AUTO_COMPACT_DEFAULT as (typeof AUTO_COMPACT_CHOICES)[number]);
}

/** What is in force: the point, or 'off'. */
export function autoCompactChoice(config: AutoCompactConfig): AutoCompactChoice {
	return config.compactionAuto === false ? 'off' : point(config);
}

/** The share of the window (0.6 to 0.8) where a chat compacts by itself, or null when Off. */
export function autoCompactFraction(config: AutoCompactConfig): number | null {
	const choice = autoCompactChoice(config);

	return choice === 'off' ? null : choice / 100;
}

/** The saved keys to write to put `choice` in force, nothing when it already is. Values are what the settings file keeps. */
export function autoCompactUpdates(choice: AutoCompactChoice, config: AutoCompactConfig): Array<[string, string | boolean]> {
	if (autoCompactChoice(config) === choice) return [];

	if (choice === 'off') return [['compactionAuto', false]];

	const updates: Array<[string, string | boolean]> = [];

	if (point(config) !== choice) updates.push(['compactionAutoAt', String(choice)]);

	if (config.compactionAuto === false) updates.push(['compactionAuto', true]);

	return updates;
}

/**
 * Puts `choice` in force by writing its keys one after the other through `change` (the settings autosave, which answers true when the
 * value was kept). If a write fails the next is NOT written, so the two keys never end up half changed. True when everything was kept.
 */
export async function writeAutoCompact(
	choice: AutoCompactChoice,
	config: AutoCompactConfig,
	change: (key: string, value: string | boolean) => Promise<boolean>
): Promise<boolean> {
	for (const [key, value] of autoCompactUpdates(choice, config)) {
		if (!(await change(key, value))) return false;
	}

	return true;
}
