<script lang="ts">
	/**
	 * The chat model's settings, in a dialog: what the model can hold, how fast it runs, and the summary helper.
	 * They are saved by the desktop app (~/.margin/server.env) and apply when the model starts.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import type { ServerConfig } from '#lib/services/systems.service.ts';
	import { modelsInstalled } from '#lib/stores/models-installed.svelte.ts';
	import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
	import { hasNoDrafter, NO_DRAFTER_WORDS } from '#lib/utils/models-installed.ts';
	import { untrack } from 'svelte';

	interface Props {
		open: boolean;
		config: ServerConfig | null;
		onsave: (values: Record<string, string>, restart: boolean) => void;
	}

	let { config, onsave, open = $bindable(false) }: Props = $props();
	let draft = $state<Record<string, string>>({});

	$effect(() => {
		if (open && config) {
			const values = config.config;

			untrack(() => (draft = { ...values }));
		}
	});

	// which model is running, and whether it has a drafter: the drafter control is a real switch only for a model that has one
	$effect(() => {
		if (open) untrack(() => void modelsInstalled.refresh());
	});

	const noDrafter = $derived(hasNoDrafter(modelsInstalled.data));

	// the live browser page sits over the window: it steps aside while this is open. Untracked: the counter is
	// changed here, never read, or this would re-run itself forever
	$effect(() => {
		if (!open) return;

		untrack(() => sidePanel.cover());

		return () => untrack(() => sidePanel.uncover());
	});

	type Field = { key: string; label: string; hint: string; show?: (v: string) => string };

	/** a control that would do nothing is shown off, with the reason, instead of being a switch that does nothing */
	const locked = (key: string) => key === 'DRAFTER' && noDrafter;

	const SECTIONS: { title: string; fields: Field[] }[] = [
		{
			fields: [
				{
					hint: 'How much of the chat it sees at once',
					key: 'CONTEXT',
					label: 'Context window',
					show: (v) => `${Number(v) / 1024}K`
				},
				{ hint: 'f16 exact, q4_0 smallest', key: 'CACHE_TYPE', label: 'KV cache' },
				{
					hint: 'The next message loads it again',
					key: 'IDLE_SLEEP',
					label: 'Free memory when idle',
					show: (v) => (v === '0' ? 'never' : `${Number(v) / 60} min`)
				}
			],
			title: 'Memory'
		},
		{
			fields: [
				{ hint: '99 = all of them', key: 'GPU_LAYERS', label: 'GPU layers' },
				{ hint: 'Answers at once', key: 'PARALLEL', label: 'Parallel slots' },
				{ hint: '', key: 'FLASH_ATTN', label: 'Flash attention' },
				{ hint: 'Guesses ahead to write faster', key: 'DRAFTER', label: 'Speed-up drafter' }
			],
			title: 'Speed'
		},
		{
			fields: [
				{
					hint: 'A small model writes summaries',
					key: 'SUMMARIZER',
					label: 'Summary model',
					show: (v) => (v === '1' ? 'on' : 'off')
				},
				{ hint: 'Seconds it stays loaded', key: 'SUMMARY_IDLE', label: 'Unload after' }
			],
			title: 'Summaries'
		}
	];

	const changed = $derived(
		config ? Object.keys(draft).some((k) => draft[k] !== config.config[k]) : false
	);
	/** a few short choices (on/off, 1-4, the cache types) read better as buttons than as a dropdown */
	const isPair = (key: string) => (config?.choices[key]?.length ?? 0) <= 4;
</script>

<Dialog.Root bind:open>
	<Dialog.Content
		class="gap-0 p-0 md:w-[calc(100vw-4rem)]! md:max-w-3xl!"
		data-testid="model-config"
	>
		<Dialog.Header class="border-b border-border/40 p-5">
			<Dialog.Title class="text-title">Chat model</Dialog.Title>

			<Dialog.Description class="text-body-sm text-muted-foreground"
				>Applies when the model starts.</Dialog.Description
			>
		</Dialog.Header>

		<div class="grid max-h-[70vh] grid-cols-1 gap-x-12 gap-y-6 overflow-y-auto p-6 md:grid-cols-2">
			{#each SECTIONS as section (section.title)}
				<section class="space-y-3">
					<h3 class="text-caption font-medium tracking-wide text-muted-foreground uppercase">
						{section.title}
					</h3>

					{#each section.fields as field (field.key)}
						<div class="flex items-center justify-between gap-4">
							<div class="min-w-0">
								<div class="text-body-sm">{field.label}</div>

								{#if locked(field.key)}
									<div class="text-caption text-muted-foreground" data-testid="drafter-none">
										{NO_DRAFTER_WORDS}
									</div>
								{:else if field.hint}<div class="text-caption text-muted-foreground">
										{field.hint}
									</div>{/if}
							</div>

							{#if config?.choices[field.key] && isPair(field.key)}
								<div class="flex shrink-0 rounded-lg bg-muted p-0.5">
									{#each config.choices[field.key] ?? [] as choice (choice)}
										<button
											aria-disabled={locked(field.key)}
											aria-pressed={draft[field.key] === choice}
											class="min-h-11 rounded-md px-3 py-1 text-body-sm md:min-h-0 {draft[
												field.key
											] === choice
												? 'bg-background text-foreground'
												: 'text-muted-foreground'} {locked(field.key)
												? 'cursor-not-allowed opacity-50'
												: ''}"
											disabled={locked(field.key)}
											name={field.key}
											onclick={() => (draft[field.key] = choice)}
											type="button">{field.show ? field.show(choice) : choice}</button
										>
									{/each}
								</div>
							{:else if config?.choices[field.key]}
								<select
									bind:value={draft[field.key]}
									class="min-w-24 shrink-0 rounded-lg border bg-background py-1.5 pr-8 pl-3 text-body-sm"
									name={field.key}
								>
									{#each config.choices[field.key] ?? [] as choice (choice)}<option value={choice}
											>{field.show ? field.show(choice) : choice}</option
										>{/each}
								</select>
							{:else}
								<input
									bind:value={draft[field.key]}
									class="w-20 shrink-0 rounded-lg border bg-background px-2.5 py-1.5 text-right text-body-sm"
									inputmode="numeric"
									name={field.key}
								/>
							{/if}
						</div>
					{/each}
				</section>
			{/each}
		</div>

		<Dialog.Footer class="gap-2 border-t border-border/40 p-4">
			<Button onclick={() => (open = false)} variant="ghost">Cancel</Button>

			<Button
				disabled={!changed}
				onclick={() => onsave($state.snapshot(draft), false)}
				variant="secondary">Save</Button
			>

			<Button disabled={!changed} onclick={() => onsave($state.snapshot(draft), true)}
				>Save and restart</Button
			>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
