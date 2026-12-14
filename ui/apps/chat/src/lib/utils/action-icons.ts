import ArrowClockwiseIcon from 'phosphor-svelte/lib/ArrowClockwiseIcon';
import ArrowCounterClockwiseIcon from 'phosphor-svelte/lib/ArrowCounterClockwiseIcon';
import ArrowSquareOutIcon from 'phosphor-svelte/lib/ArrowSquareOutIcon';
import ArrowsLeftRightIcon from 'phosphor-svelte/lib/ArrowsLeftRightIcon';
import ClockCounterClockwiseIcon from 'phosphor-svelte/lib/ClockCounterClockwiseIcon';
import DownloadSimpleIcon from 'phosphor-svelte/lib/DownloadSimpleIcon';
import PauseIcon from 'phosphor-svelte/lib/PauseIcon';
import PencilSimpleIcon from 'phosphor-svelte/lib/PencilSimpleIcon';
import PlayIcon from 'phosphor-svelte/lib/PlayIcon';
import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
import PowerIcon from 'phosphor-svelte/lib/PowerIcon';
import QuestionIcon from 'phosphor-svelte/lib/QuestionIcon';
import SignOutIcon from 'phosphor-svelte/lib/SignOutIcon';
import SlidersIcon from 'phosphor-svelte/lib/SlidersIcon';
import StopIcon from 'phosphor-svelte/lib/StopIcon';
import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
import UploadSimpleIcon from 'phosphor-svelte/lib/UploadSimpleIcon';
import type { Component } from 'svelte';

export type ActionIcon = Component<{
	size?: number | string;
	weight?: 'bold' | 'fill' | 'regular';
}>;

/**
 * THE one place that says which icon an action verb gets. Every action button (ActionButton) reads it, so "Restart" looks the same on the
 * Systems page, the stale-service toast and anywhere else. Keys are lower case; spaces and dashes are the same thing.
 * Configure, edit-settings and similar all use Sliders, on purpose: one picture for "change how this behaves".
 */
export const ACTION_ICONS: Readonly<Record<string, ActionIcon>> = {
	'add another account': PlusIcon,
	'change model': ArrowsLeftRightIcon,
	configure: SlidersIcon,
	delete: TrashIcon,
	disconnect: SignOutIcon,
	edit: PencilSimpleIcon,
	'get another model': PlusIcon,
	'get it': DownloadSimpleIcon,
	'how to get it': QuestionIcon,
	open: ArrowSquareOutIcon,
	pause: PauseIcon,
	'open docker': ArrowSquareOutIcon,
	'recent restarts': ClockCounterClockwiseIcon,
	reconnect: ArrowClockwiseIcon,
	remove: TrashIcon,
	reset: ArrowCounterClockwiseIcon,
	restart: ArrowClockwiseIcon,
	resume: PlayIcon,
	retry: ArrowClockwiseIcon,
	'run now': PlayIcon,
	'sign out': SignOutIcon,
	'sign out of everything': SignOutIcon,
	start: PlayIcon,
	stop: StopIcon,
	'try again': ArrowClockwiseIcon,
	'turn off': PowerIcon,
	'turn on': PowerIcon,
	undo: ArrowCounterClockwiseIcon,
	upload: UploadSimpleIcon
};

/** the verbs whose icon is a turning arrow: it spins while the action runs (only when motion is allowed) */
const SPINNING = new Set(['reconnect', 'restart', 'retry', 'try again']);

function key(verb: string): string {
	return verb
		.trim()
		.toLowerCase()
		.replace(/[-_\s]+/g, ' ');
}

/** the icon for a verb, or null for a verb that has none (the button then shows its words alone; never an error) */
export function actionIcon(verb: string | undefined): ActionIcon | null {
	if (!verb) return null;

	return Object.hasOwn(ACTION_ICONS, key(verb)) ? ACTION_ICONS[key(verb)] : null;
}

export function actionSpins(verb: string | undefined): boolean {
	return verb ? SPINNING.has(key(verb)) : false;
}
