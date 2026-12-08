<script lang="ts">
	/**
	 * THE one layout for a card that has a status pill and action buttons: the pill at the top right, the buttons below it,
	 * aligned to the right edge. Used by HomeRow (so by the Systems page, the connectors and the browser logins) and by ForYouCard on Home. Do not copy
	 * this markup into another place: use this component (tests/unit/status-actions-guard.test.ts lists the users).
	 */
	import Hint from '#lib/components/app/misc/Hint.svelte';
	import StatusDot, { type DotState } from '#lib/components/app/misc/StatusDot.svelte';
	import { statusHint } from '#lib/utils/home-summary.ts';
	import type { Component, Snippet } from 'svelte';

	export type Tone = 'attention' | 'quiet' | 'good' | 'bad';

	interface Props {
		/** an optional icon before the words, so the state reads at a glance */
		status?: { text: string; tone?: Tone; icon?: Component<{ size?: number | string }>; /** still coming up: a pulsing dot */ starting?: boolean; /** what the state means, shown on hover (and read out); defaults to the known words for the status */ hint?: string };
		actions?: Snippet;
	}

	let { actions, status }: Props = $props();

	/** good = running, bad = down (red), attention = needs a look, quiet = stopped on purpose (hollow ring), starting = pulsing */
	function dotState(s: { tone?: Tone; starting?: boolean }): DotState {
		if (s.starting) return 'starting';

		return s.tone === 'good' ? 'running' : s.tone === 'bad' ? 'down' : s.tone === 'attention' ? 'attention' : 'stopped';
	}

	const tones = {
		attention: 'bg-primary/10 text-primary',
		bad: 'bg-destructive/10 text-destructive',
		good: 'bg-emerald-500/10 text-foreground',
		quiet: 'bg-muted text-muted-foreground'
	};
</script>

<div class="relative ml-auto flex shrink-0 flex-col items-end gap-3" data-testid="status-actions">
	{#if status}
		{@const Icon = status.icon}

		<Hint class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-caption {tones[status.tone ?? 'quiet']}" testid="row-status" text={status.hint ?? statusHint(status.text)}>{#if Icon}<Icon size={14} />{:else}<StatusDot state={dotState(status)} />{/if}{status.text}</Hint>
	{/if}

	{#if actions}<div class="flex flex-wrap items-center justify-end gap-2" data-testid="status-actions-buttons">{@render actions()}</div>{/if}
</div>
