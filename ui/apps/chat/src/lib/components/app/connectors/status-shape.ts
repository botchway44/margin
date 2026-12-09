import type { DotState } from '#lib/components/app/misc/StatusDot.svelte';
import type { StatusShape, StatusView } from '#lib/utils/connector-entries.ts';
import RadioButtonIcon from 'phosphor-svelte/lib/RadioButtonIcon';
import SquareIcon from 'phosphor-svelte/lib/SquareIcon';
import WarningIcon from 'phosphor-svelte/lib/WarningIcon';
import type { Component } from 'svelte';

type Icon = Component<{ size?: number | string }>;

const SHAPES: Record<StatusShape, { icon?: Icon; dot?: DotState }> = {
	'filled-dot': { dot: 'running' },
	'hollow-ring': { dot: 'stopped' },
	pending: { dot: 'starting' },
	'ring-dot': { icon: RadioButtonIcon },
	square: { icon: SquareIcon },
	triangle: { icon: WarningIcon }
};

/** The status as the shared row and pill take it: words, colour tone, hint, and a SHAPE (an icon or a dot), never colour alone. */
export function rowStatus(view: StatusView): { text: string; tone: StatusView['tone']; hint: string; icon?: Icon; dot?: DotState } {
	return { hint: view.hint, text: view.text, tone: view.tone, ...SHAPES[view.shape] };
}
