<!--
	Search section of the settings (slug memory): the one switch "Search by meaning too", the store's own word on how it is going (one line), the model's download
	while it runs, and the action that removes the meaning index. The switch is an ordinary registry field, saved by the settings autosave; turning it
	on without the model fetches the model (the store's `embedding` download). Removing asks first and is offered only while the switch is off.
-->
<script lang="ts">
	import DialogConfirmation from '#lib/components/app/dialogs/DialogConfirmation.svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import ModelDownloads from '#lib/components/app/models/installed/ModelDownloads.svelte';
	import {
		SettingsChatFields,
		SettingsChatFieldsInset
	} from '#lib/components/app/settings/index.ts';
	import { SETTINGS_KEYS } from '#lib/constants/index.ts';
	import { hybridSearch } from '#lib/stores/hybrid-search.svelte.ts';
	import { modelsDownloads } from '#lib/stores/models-downloads.svelte.ts';
	import { hybridStatusLine } from '#lib/utils/hybrid-search.ts';
	import { onMount } from 'svelte';

	interface Props {
		fields: SettingsFieldConfig[];
		/** Draw the section as a phone's inset list, for the settings sheet. */
		inset?: boolean;
		localConfig: SettingsConfigType;
		onConfigChange: (key: string, value: string | boolean) => void;
	}

	let { fields, inset = false, localConfig, onConfigChange }: Props = $props();

	/** The store's catalog id of the small model that searches by meaning. */
	const EMBEDDING_ID = 'embedding';
	const ACTIVE = ['queued', 'downloading', 'paused', 'checking'];

	let asking = $state(false);

	const status = $derived(hybridSearch.status);
	const download = $derived(
		modelsDownloads.items.find(
			(item) => item.role === 'embedding' && ACTIVE.includes(item.state)
		) ?? null
	);
	const line = $derived(hybridStatusLine(status, download));
	// the switch is off and there is something to remove
	const canRemove = $derived(status !== null && status.embedded > 0);
	const removeBlocked = $derived(status?.mode === 'on' || download !== null);

	onMount(() => {
		hybridSearch.start();
		modelsDownloads.start();

		return () => {
			hybridSearch.stop();
			modelsDownloads.stop();
		};
	});

	async function change(key: string, value: string | boolean) {
		onConfigChange(key, value);

		if (key !== SETTINGS_KEYS.HYBRID_SEARCH || value !== true) return;

		// turned on without the model: fetch it (the store refuses with a sentence when it cannot; the download row shows it)
		await hybridSearch.refresh();

		if (hybridSearch.status?.modelFile === 'missing' && download === null) {
			await modelsDownloads.getEmbedding(EMBEDDING_ID);
		}
	}

	async function remove() {
		asking = false;
		await hybridSearch.remove();
	}
</script>

{#snippet statusBlock()}
	<div class="space-y-2">
		<p class="text-body-sm text-muted-foreground" data-testid="hybrid-status">{line}</p>

		<ModelDownloads role="embedding" />

		{#if modelsDownloads.problem}
			<p class="text-body-sm text-destructive" role="alert">{modelsDownloads.problem}</p>
		{/if}
	</div>
{/snippet}

{#snippet removeBlock()}
	{#if canRemove}
		<div class="space-y-2" data-testid="hybrid-remove">
			<p class="text-label">Remove the meaning index</p>

			<p class="text-caption text-muted-foreground">
				{removeBlocked
					? 'Turn off search by meaning first.'
					: 'Deletes what Margin saved about the meaning of your chats. Search by words stays.'}
			</p>

			<ActionButton
				busy={hybridSearch.busy}
				data-testid="hybrid-remove-button"
				disabled={removeBlocked || hybridSearch.busy}
				onclick={() => (asking = true)}
				variant="outline"
				verb="Remove"
			/>

			{#if hybridSearch.problem}
				<p class="text-body-sm text-destructive" role="alert">{hybridSearch.problem}</p>
			{/if}
		</div>
	{/if}
{/snippet}

{#snippet heading()}
	<div data-testid="hybrid-heading">
		<h3 class="text-heading">
			Search your chats
			<span
				class="ml-2 rounded-full border border-border px-2 py-0.5 align-middle text-caption text-muted-foreground"
				data-testid="hybrid-experimental">Experimental</span
			>
		</h3>

		<p class="text-body-sm text-muted-foreground">How Margin finds what you said before.</p>
	</div>
{/snippet}

{#if inset}
	<div class="flex flex-col gap-4">
		<div class="px-4 pt-3">{@render heading()}</div>

		<SettingsChatFieldsInset {fields} {localConfig} onConfigChange={change} />

		<div class="px-4">{@render statusBlock()}</div>

		<div class="px-4">{@render removeBlock()}</div>
	</div>
{:else}
	<div class="space-y-6">
		{@render heading()}

		<div class="space-y-2">
			<SettingsChatFields {fields} {localConfig} onConfigChange={change} />

			{@render statusBlock()}
		</div>

		{@render removeBlock()}
	</div>
{/if}

<DialogConfirmation
	cancelText="Keep it"
	confirmText="Remove"
	description="This deletes what Margin saved about the meaning of your chats. Search by words and your chats are not touched. Turn the setting on again to build it again."
	onCancel={() => (asking = false)}
	onConfirm={() => void remove()}
	open={asking}
	title="Remove the meaning index?"
	variant="destructive"
/>
