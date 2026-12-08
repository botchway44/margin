<script lang="ts">
	import Loadable from '#lib/components/app/misc/Loadable.svelte';
	import SkeletonRows from '#lib/components/app/misc/SkeletonRows.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { Checkbox } from '@ggml-org/llama-ui/ui/checkbox';
	import { Input } from '@ggml-org/llama-ui/ui/input';
	import { Label } from '@ggml-org/llama-ui/ui/label';
	import {
		chooseSummarizer,
		getSummarizer,
		testSummarizer,
		type SummarizerState
	} from '#lib/services/summarizer.ts';
	import { onMount } from 'svelte';
	import { fade } from 'svelte/transition';

	interface Props {
		/** Drawn inside the phone's settings sheet. */
		inset?: boolean;
	}

	let { inset = false }: Props = $props();

	let info = $state<SummarizerState | null>(null);
	let loadError = $state('');
	let provider = $state('');
	let model = $state('');
	let allowExternal = $state(false);
	let message = $state('');
	let messageIsError = $state(false);
	let busy = $state(false);

	const chosen = $derived(info?.providers.find((p) => p.id === provider));
	const changed = $derived(
		info !== null &&
			(provider !== info.provider || model !== info.model || allowExternal !== info.allowExternal)
	);
	const needsConsent = $derived(Boolean(chosen?.leavesMachine));
	const canSave = $derived(
		Boolean(chosen?.available) && changed && (!needsConsent || allowExternal) && !busy
	);

	function load(next: SummarizerState) {
		info = next;
		provider = next.provider;
		model = next.model;
		allowExternal = next.allowExternal;
	}

	async function read(): Promise<void> {
		loadError = '';

		try {
			load(await getSummarizer());
		} catch (error) {
			loadError = error instanceof Error ? error.message : String(error);
		}
	}

	onMount(read);

	function pick(id: string) {
		provider = id;
		model = '';
		allowExternal = false;
		message = '';
	}

	async function save() {
		busy = true;
		message = '';
		try {
			load(await chooseSummarizer(provider, model, allowExternal));
			message = 'Saved. The next compaction uses this.';
			messageIsError = false;
		} catch (error) {
			message = error instanceof Error ? error.message : String(error);
			messageIsError = true;
		} finally {
			busy = false;
		}
	}

	async function test() {
		busy = true;
		message = 'Testing with a made-up two-line chat (nothing of yours is sent)...';
		messageIsError = false;
		try {
			const result = await testSummarizer();

			message = `Works (${result.model}): "${result.summary.trim().slice(0, 160)}"`;
		} catch (error) {
			message = error instanceof Error ? error.message : String(error);
			messageIsError = true;
		} finally {
			busy = false;
		}
	}
</script>

<div in:fade={{ duration: 150 }} class={inset ? 'space-y-4 px-4 py-3' : 'space-y-4'}>
	<div>
		<h3 class="text-heading">Who writes the summaries</h3>

		<p class="text-body-sm text-muted-foreground">
			When a chat gets long, it is compacted: the old part becomes a summary. Pick what writes that
			summary. The choice is kept by the chat store, so it is the same in the browser and the desktop
			app. The original text is always saved as files too.
		</p>
	</div>

	<Loadable back={false} onretry={read} state={{ count: info ? 1 : 0, failed: loadError !== '', loaded: info !== null }} testid="summaries" what="the summary settings">
		{#snippet skeleton()}<SkeletonRows count={3} rowClass="h-[4.5rem] rounded-lg" />{/snippet}

{#if info}
		<div class="space-y-2" role="radiogroup" aria-label="Summary writer">
			{#each info.providers as p (p.id)}
				<label
					class="flex cursor-pointer gap-3 rounded-lg border p-3 {provider === p.id
						? 'border-primary'
						: 'border-border'} {p.available ? '' : 'opacity-50'}"
				>
					<input
						type="radio"
						name="summary-provider"
						class="mt-1"
						value={p.id}
						checked={provider === p.id}
						disabled={!p.available}
						onchange={() => pick(p.id)}
					/>

					<span class="space-y-1">
						<span class="block text-body-sm font-medium">
							{p.label}

							{#if p.leavesMachine}
								<span
									class="ml-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-caption text-amber-600 dark:text-amber-400"
									>sends text off this Mac</span
								>
							{/if}

							{#if !p.available}
								<span class="ml-1 text-caption text-muted-foreground">(not available here)</span>
							{/if}
						</span>

						<span class="block text-caption text-muted-foreground">{p.note}</span>
					</span>
				</label>
			{/each}
		</div>

		{#if chosen?.choosesModel}
			<div class="space-y-2">
				<Label for="summary-model">Model</Label>

				<Input
					id="summary-model"
					bind:value={model}
					placeholder={chosen.models.length ? 'default' : 'empty = the default model'}
					autocomplete="off"
				/>

				{#if chosen.models.length}
					<div class="flex flex-wrap gap-2">
						{#each chosen.models as name (name)}
							<Button
								size="sm"
								variant={model === name ? 'default' : 'outline'}
								onclick={() => (model = name)}>{name}</Button
							>
						{/each}
					</div>
				{/if}
			</div>
		{/if}

		{#if needsConsent}
			<div class="flex items-start gap-2 rounded-lg border border-amber-500/40 p-3">
				<Checkbox id="summary-consent" bind:checked={allowExternal} />

				<Label for="summary-consent" class="text-body-sm leading-snug">
					I understand that the text of my conversations is sent to {chosen?.label.split('(')[0].trim()}
					when a chat is compacted, and I allow it.
				</Label>
			</div>
		{/if}

		<div class="flex flex-wrap items-center gap-2">
			<Button disabled={!canSave} onclick={save}>Save</Button>

			<Button variant="outline" disabled={busy || changed} onclick={test}>Test it</Button>

			{#if changed}
				<span class="text-caption text-muted-foreground">Save before you test.</span>
			{/if}
		</div>

		{#if message}
			<p class="text-body-sm {messageIsError ? 'text-destructive' : 'text-muted-foreground'}">
				{message}
			</p>
		{/if}
{/if}
	</Loadable>
</div>
