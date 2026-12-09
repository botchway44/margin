<script lang="ts">
	/** Home's one compact Systems line: live health dots, a plain sentence when something needs attention, and a link to the Systems page. */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import SkeletonBlock from '#lib/components/app/misc/SkeletonBlock.svelte';
	import Hint from '#lib/components/app/misc/Hint.svelte';
	import StatusDot from '#lib/components/app/misc/StatusDot.svelte';
	import type { SystemsState } from '#lib/services/systems.service.ts';
	import { systemsHealth } from '#lib/utils/home-brief.ts';
	import { LIST_ROW_CLASS, ROW_AFFORDANCE_CLASS } from '#lib/constants/css-classes.constants.ts';
	import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';

	interface Props {
		systems: SystemsState | null;
		onopen: () => void;
		/** restart (or start) the model: shown only after Margin stopped retrying it (C-172) */
		onrestart: (action: 'restart' | 'start') => void;
		/** an action on the model is running */
		restarting?: boolean;
	}

	let { onopen, onrestart, restarting = false, systems }: Props = $props();

	const health = $derived(systemsHealth(systems));

	/** a part that is down says WHY and what to do; one that runs says so */
	function partHint(label: string, ok: boolean): string {
		if (ok) return `${label}.`;

		const name = label.split(' ')[0];

		return `${label}: open Systems to start it again.${name === 'Model' ? ' Chats cannot answer until it runs.' : name === 'Store' ? ' Chats, tasks and settings are not saved until it runs.' : ''}`;
	}
</script>

<div class="border-b border-border py-1">
<button class="-mx-3 flex w-[calc(100%+1.5rem)] min-w-0 items-center gap-4 text-left {LIST_ROW_CLASS}" data-testid="home-systems-row" onclick={onopen} type="button">
	<span class="text-body-sm font-medium">Systems</span>

	<span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
		{#if !systems}
			<SkeletonBlock class="h-4 w-40 max-w-full" />
		{:else}
			{#each health.parts as part (part.label)}
				<Hint class="flex items-center gap-1.5" text={partHint(part.label, part.ok)}><StatusDot state={part.ok ? 'running' : 'down'} />{part.label}</Hint>
			{/each}
		{/if}
	</span>

	<CaretRightIcon aria-hidden="true" class={ROW_AFFORDANCE_CLASS} data-testid="row-affordance" size={14} />
</button>
</div>

{#if health.attention.length}
	<div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
		<p class="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground" data-testid="home-systems-attention"><StatusDot state={health.attentionDot} />{health.attention[0]}</p>

		{#if health.restart}
			<Button class="min-h-11 lg:min-h-9" data-testid="home-model-restart" disabled={restarting} onclick={() => health.restart && onrestart(health.restart)} size="sm" variant="secondary">{restarting ? 'Restarting...' : health.restart === 'restart' ? 'Restart' : 'Start'}</Button>
		{/if}
	</div>
{/if}
