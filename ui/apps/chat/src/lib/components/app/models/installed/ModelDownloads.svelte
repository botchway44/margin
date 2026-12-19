<script lang="ts">
	/**
	 * The downloads under way on Models (docs/plans/change-model.md 3.1 and 3.3): one row each, with its bar, its numbers and the buttons its state asks for (Pause, Resume, Cancel, Try again). The person
	 * never leaves this page to manage a download, and the chat stays usable the whole time: a download only writes files, the running model is not touched. Cancel asks first and says what it deletes. The
	 * store holds the truth; this only shows it and sends the clicks back. A refusal comes back as the store's own sentence.
	 */
	import HomeRow from '#lib/components/app/home/HomeRow.svelte';
	import DialogConfirmation from '#lib/components/app/dialogs/DialogConfirmation.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import { modelsDownloads as store } from '#lib/stores/models-downloads.svelte.ts';
	import { type DownloadItem, type DownloadRole, downloadWords } from '#lib/utils/models-downloads.ts';
	import { sizeText } from '#lib/utils/models-installed.ts';
	import DownloadSimpleIcon from 'phosphor-svelte/lib/DownloadSimpleIcon';
	import { onMount } from 'svelte';

	/** which download to show: all of them on the Models page, only the summary model on its own page */
	let { role }: { role?: DownloadRole } = $props();

	let asking = $state<DownloadItem | null>(null);

	const items = $derived(store.visible.filter((i) => role === undefined || i.role === role));

	onMount(() => {
		store.start();

		return () => store.stop();
	});

	function confirmWords(item: DownloadItem): string {
		return `This deletes the ${sizeText(item.doneBytes)} downloaded so far. You can start again later.`;
	}

	async function stopIt() {
		const item = asking;

		asking = null;

		if (item) await store.cancel(item.role);
	}
</script>

{#if items.length > 0}
	<div class="flex flex-col" data-testid="models-downloads">
		{#each items as item (item.role)}
			{@const words = downloadWords(item)}
			{@const failed = item.state === 'failed'}

			<HomeRow data={{ 'data-download': item.id, 'data-percent': String(words.percent), 'data-role': item.role, 'data-state': item.state }} icon={DownloadSimpleIcon} testid="download-row" title={item.label} wrapTitle>
				{#snippet detail()}
					<span class="block {failed ? 'text-destructive' : ''}" data-testid="download-line">{words.status}{words.line ? `: ${words.line}` : ''}</span>

					{#if !failed}
						<span aria-label="{item.label} download" aria-valuemax={100} aria-valuemin={0} aria-valuenow={words.percent} class="mt-1.5 block h-1.5 w-full overflow-hidden rounded-full bg-muted" data-testid="download-bar" role="progressbar"><span class="block h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none" style="width: {words.percent}%"></span></span>
					{/if}
				{/snippet}

				{#snippet actions()}
					{#if item.state === 'paused'}
						<ActionButton data-testid="download-resume" disabled={store.busy} onclick={() => void store.resume(item.role)} verb="Resume" />
					{:else if failed}
						<ActionButton data-testid="download-retry" disabled={store.busy} onclick={() => void store.retry(item)} verb="Try again" />
					{:else if item.state === 'downloading'}
						<ActionButton data-testid="download-pause" disabled={store.busy} onclick={() => void store.pause(item.role)} variant="secondary" verb="Pause" />
					{/if}

					{#if item.state !== 'checking'}
						<ActionButton class="text-destructive" data-testid="download-cancel" disabled={store.busy} onclick={() => (asking = item)} variant="ghost" verb="Cancel" />
					{/if}
				{/snippet}
			</HomeRow>
		{/each}

		{#if store.problem && (role === undefined || store.problemRole === role)}<p class="py-2 text-body-sm text-destructive" data-testid="download-problem" role="alert">{store.problem}</p>{/if}
	</div>

	<DialogConfirmation
		cancelText="Keep downloading"
		confirmText="Delete"
		description={asking ? confirmWords(asking) : ''}
		onCancel={() => (asking = null)}
		onConfirm={() => void stopIt()}
		open={asking !== null}
		title={asking ? `Stop downloading ${asking.label}?` : ''}
		variant="destructive"
	/>
{/if}
