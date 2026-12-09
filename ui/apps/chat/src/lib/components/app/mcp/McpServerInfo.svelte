<script lang="ts">
	import * as Collapsible from '@ggml-org/llama-ui/ui/collapsible';
	import DisclosureTrigger from '#lib/components/app/misc/DisclosureTrigger.svelte';

	interface Props {
		instructions?: string;
		class?: string;
	}

	let { class: className, instructions }: Props = $props();

	let isExpanded = $state(false);
</script>

{#if instructions}
	<Collapsible.Root bind:open={isExpanded} class={className}>
		<DisclosureTrigger class="text-caption text-muted-foreground hover:text-foreground">
			<span>Server instructions</span>
		</DisclosureTrigger>

		<Collapsible.Content>
			<p class="mt-2 rounded bg-muted/50 p-2 text-caption text-muted-foreground">
				{instructions}
			</p>
		</Collapsible.Content>
	</Collapsible.Root>
{/if}
