import type { PermissionSetting } from '#lib/utils/connector-permissions.ts';
import CheckCircleIcon from 'phosphor-svelte/lib/CheckCircleIcon';
import HandPalmIcon from 'phosphor-svelte/lib/HandPalmIcon';
import ProhibitIcon from 'phosphor-svelte/lib/ProhibitIcon';
import SlidersIcon from 'phosphor-svelte/lib/SlidersIcon';
import type { Component } from 'svelte';

type Icon = Component<{ size?: number | string; weight?: 'bold' | 'fill' | 'regular' }>;

/** A picture for each setting, always shown WITH its words: Blocked is the ban sign, Needs approval the raised hand, Always allow the tick. "Mixed" (a group whose tools differ) is the sliders. */
export const SETTING_ICONS: Record<PermissionSetting | 'mixed', Icon> = {
	allow: CheckCircleIcon,
	ask: HandPalmIcon,
	blocked: ProhibitIcon,
	mixed: SlidersIcon
};
