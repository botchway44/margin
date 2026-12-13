<script lang="ts">
	/**
	 * Every cell of a change in a wide dialog, with Approve and Deny here too: nobody approves cells they could not see. Approve only asks the
	 * desktop app (its own native dialog signs); this dialog can approve nothing by itself.
	 */
	import ChangeCells from './ChangeCells.svelte';
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import { type ChangeRecord, headline, oneLine } from '#lib/utils/change-approve.ts';

	interface Props {
		open: boolean;
		change: ChangeRecord;
		/** the card's buttons are offered here too only while the change is waiting and the desktop app can ask */
		canApprove: boolean;
		busy: boolean;
		onapprove: () => void;
		ondeny: () => void;
	}

	let { busy, canApprove, change, onapprove, ondeny, open = $bindable(false) }: Props = $props();
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="content-start gap-0 p-0 md:w-[calc(100vw-4rem)]! md:max-w-2xl!" data-testid="change-review-dialog">
		<Dialog.Header class="border-b border-border/40 p-5 [&>button]:top-3! [&>button]:right-3!">
			<Dialog.Title class="text-title break-words">{headline(change)}</Dialog.Title>

			<Dialog.Description class="text-body-sm break-words text-muted-foreground">Tab: {oneLine(change.tabTitle, 60)} &middot; {oneLine(change.account, 100)}</Dialog.Description>
		</Dialog.Header>

		<div class="max-h-[60vh] overflow-y-auto p-5" data-testid="change-review-cells">
			<ChangeCells cells={change.cells} limit={400} />
		</div>

		{#if change.state === 'waiting'}
			<div class="flex flex-wrap items-center justify-end gap-3 border-t border-border/40 p-4">
				{#if canApprove}
					<ActionButton data-testid="change-review-approve" disabled={busy} onclick={() => { open = false; onapprove(); }} verb="Approve" />
				{:else}
					<span class="mr-auto text-caption text-muted-foreground">Approve it in Margin's desktop app.</span>
				{/if}

				<ActionButton data-testid="change-review-deny" disabled={busy} onclick={() => { open = false; ondeny(); }} variant="outline" verb="Deny" />
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
