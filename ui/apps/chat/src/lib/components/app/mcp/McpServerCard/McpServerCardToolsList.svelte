<script lang="ts">
	import { Badge } from '@ggml-org/llama-ui/ui/badge';
	import * as Collapsible from '@ggml-org/llama-ui/ui/collapsible';
	import DisclosureTrigger from '#lib/components/app/misc/DisclosureTrigger.svelte';

	interface Tool {
		name: string;
		description?: string;
	}

	interface Props {
		tools: Tool[];
	}

	let { tools }: Props = $props();

	let isExpanded = $state(false);
	let toolsCount = $derived(tools.length);
</script>

<Collapsible.Root bind:open={isExpanded}>
	<DisclosureTrigger class="text-caption text-muted-foreground hover:text-foreground">
		<span>{toolsCount} tools available · Show details</span>
	</DisclosureTrigger>

	<Collapsible.Content>
		<div class="mt-2 max-h-64 space-y-3 overflow-y-auto">
			{#each tools as tool (tool.name)}
				<div>
					<Badge variant="secondary">{tool.name}</Badge>

					{#if tool.description}
						<p class="mt-1 text-caption text-muted-foreground">{tool.description}</p>
					{/if}
				</div>
			{/each}
		</div>
	</Collapsible.Content>
</Collapsible.Root>
