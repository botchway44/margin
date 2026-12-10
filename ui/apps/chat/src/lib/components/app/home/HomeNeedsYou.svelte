<script lang="ts">
	/**
	 * "Needs you" (C-204): the newest urgent updates that stay on Home until the person opens, finishes or postpones them. Three cards, then "+N more"
	 * to the full list. With nothing urgent (or on an older store) there is no section at all. Done and Later are saved in the store; Home refreshes after.
	 */
	import CountBadge from '#lib/components/app/badges/CountBadge.svelte';
	import NeedsYouCard from './NeedsYouCard.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { describeError } from '#lib/services/store-error.ts';
	import { handleUpdate, type NeedsListing, type UpdateItem } from '#lib/services/updates.service.ts';
	import { laterUntil, needsRow } from '#lib/utils/needs-you.ts';

	interface Props {
		needs: NeedsListing | null;
		onopen: (item: UpdateItem) => void;
		onchanged: () => void;
		/** says a plain-words note on Home when Done or Later did not save */
		onfail: (text: string) => void;
		onmore: () => void;
	}

	let { needs, onchanged, onfail, onmore, onopen }: Props = $props();

	const row = $derived(needsRow(needs));

	async function change(item: UpdateItem, how: 'done' | 'later') {
		try {
			await (how === 'later' ? handleUpdate(item.id, how, laterUntil(new Date())) : handleUpdate(item.id, how));
			onchanged();
		} catch (error) {
			onfail(`Could not mark it ${how === 'done' ? 'done' : 'for later'}: ${describeError(error)}`);
		}
	}
</script>

{#if row.shown.length > 0}
	<section class="mb-8 min-w-0" data-testid="home-needs-you">
		<h2 class="mb-4 flex items-center gap-2 text-body font-medium text-muted-foreground">Needs you <CountBadge count={needs?.total ?? 0} data-testid="needs-total" label="{needs?.total ?? 0} need you" /></h2>

		<div class="flex flex-col divide-y divide-border/60 overflow-hidden rounded-2xl bg-background" data-testid="needs-list">
			{#each row.shown as item (item.id)}
				<NeedsYouCard {item} ondone={() => change(item, 'done')} onlater={() => change(item, 'later')} onopen={() => onopen(item)} />
			{/each}
		</div>

		{#if row.more > 0}
			<Button class="mt-2 min-h-11 w-full text-muted-foreground lg:min-h-9 lg:w-auto" data-testid="needs-more" onclick={onmore} variant="ghost">+{row.more} more</Button>
		{/if}
	</section>
{/if}
