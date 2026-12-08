<script lang="ts">
	/** Home's one compact Systems line: live health dots, a plain sentence when something needs attention, and a link to the Systems page. */
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import StatusDot from '#lib/components/app/misc/StatusDot.svelte';
	import type { SystemsState } from '#lib/services/systems.service.ts';
	import { systemsHealth } from '#lib/utils/home-brief.ts';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';

	interface Props {
		systems: SystemsState | null;
		onopen: () => void;
	}

	let { onopen, systems }: Props = $props();

	const health = $derived(systemsHealth(systems));
</script>

<button class="flex min-h-14 w-full min-w-0 items-center gap-4 rounded-xl bg-muted/30 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none" data-testid="home-systems-row" onclick={onopen} type="button">
	<span class="text-body-sm font-medium">Systems</span>

	<span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
		{#if !systems}
			<SkeletonBlock class="h-4 w-40 max-w-full" />
		{:else}
			{#each health.parts as part (part.label)}
				<span class="flex items-center gap-1.5"><StatusDot state={part.ok ? 'running' : 'down'} />{part.label}</span>
			{/each}
		{/if}
	</span>

	<CaretRightIcon class="shrink-0 text-muted-foreground" size={14} />
</button>

{#if health.attention.length}
	<p class="mt-2 flex items-center gap-1.5 px-4 text-caption text-muted-foreground" data-testid="home-systems-attention"><StatusDot state="down" />{health.attention[0]}</p>
{/if}
