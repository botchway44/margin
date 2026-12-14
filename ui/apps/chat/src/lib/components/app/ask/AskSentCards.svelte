<script lang="ts">
	/** The cards of a message that was sent (docs/plans/select-and-ask.md 3.4): numbered, read only. Pressing one shows its words, comment and where it came from. */
	import AskCard from '#lib/components/app/ask/AskCard.svelte';
	import { itemOfExtra } from '#lib/services/ask-parts.ts';
	import type { DatabaseMessageExtraSelection } from '#lib/types/index.ts';

	interface Props {
		extras: DatabaseMessageExtraSelection[];
	}

	let { extras }: Props = $props();
	let opened = $state<number | null>(null);
	const items = $derived(extras.map((extra, i) => itemOfExtra(extra, `sent-${i}`)));
</script>

<div class="flex flex-wrap justify-end gap-2" role="list">
	{#each items as item, i (item.id)}
		<AskCard {item} n={i + 1} onopen={(open) => (opened = open ? i : opened === i ? null : opened)} open={opened === i} readonly total={items.length} />
	{/each}
</div>
