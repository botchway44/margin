<script lang="ts">
	/**
	 * THE one layout for a card that has a status pill and action buttons: the pill at the top right, the buttons below it,
	 * aligned to the right edge. Used by HomeRow (so by the Systems page, the connectors and the browser logins) and by ForYouCard on Home. Do not copy
	 * this markup into another place: use this component (tests/unit/status-actions-guard.test.ts lists the users).
	 */
	import type { Snippet } from 'svelte';

	export type Tone = 'attention' | 'quiet' | 'good' | 'bad';

	interface Props {
		status?: { text: string; tone?: Tone };
		actions?: Snippet;
	}

	let { actions, status }: Props = $props();

	const tones = {
		attention: 'bg-primary/10 text-primary',
		bad: 'bg-destructive/10 text-destructive',
		good: 'bg-muted text-foreground',
		quiet: 'bg-muted text-muted-foreground'
	};
</script>

<div class="relative ml-auto flex shrink-0 flex-col items-end gap-2" data-testid="status-actions">
	{#if status}<span class="rounded-full px-2 py-0.5 text-caption {tones[status.tone ?? 'quiet']}" data-testid="row-status">{status.text}</span>{/if}

	{#if actions}<div class="flex flex-wrap justify-end gap-1.5" data-testid="status-actions-buttons">{@render actions()}</div>{/if}
</div>
