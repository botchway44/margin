<script lang="ts">
	/**
	 * "Next to drop": what the next compaction would fold into its summary, so nothing vanishes by surprise. Names and sizes only,
	 * never a preview of the text. Plain rows: the messages are in the chat, and the chat is where to read them.
	 */
	import ContextLine from './ContextLine.svelte';
	import ContextScreen from './ContextScreen.svelte';
	import { compactedWhen } from '#lib/utils/compacted-when.ts';
	import type { DropDescription } from '#lib/utils/next-to-drop.ts';

	interface Props {
		drop: DropDescription;
		onback: () => void;
	}

	let { drop, onback }: Props = $props();
</script>

<ContextScreen {onback} subtitle="{drop.count} older {drop.count === 1 ? 'message' : 'messages'} would fold into the summary" testid="context-drop" title="Next to drop">
	<div class="flex flex-col">
		<h3 class="px-1 pb-1 text-caption font-medium tracking-wide text-muted-foreground uppercase">Oldest first</h3>

		{#each drop.oldest as item (item.id)}
			<ContextLine exact={drop.exact} label={item.name} line={compactedWhen(item.when)} testid="context-drop-oldest-{item.id}" tokens={item.tokens} />
		{/each}
	</div>

	{#if drop.biggest.length > 0}
		<div class="flex flex-col" data-testid="context-drop-biggest">
			<h3 class="px-1 pb-1 text-caption font-medium tracking-wide text-muted-foreground uppercase">Biggest tool results</h3>

			{#each drop.biggest as item (item.id)}
				<ContextLine exact={drop.exact} label={item.name} line={compactedWhen(item.when)} testid="context-drop-big-{item.id}" tokens={item.tokens} />
			{/each}
		</div>
	{/if}
</ContextScreen>
