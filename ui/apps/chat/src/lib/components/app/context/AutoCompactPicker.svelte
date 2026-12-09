<script lang="ts">
	/**
	 * Where the chat compacts by itself: 60%, 70%, 80% or Off. It writes the SAME setting as the Settings page (compactionAuto +
	 * compactionAutoAt, see utils/compaction-setting.ts), through the one autosave, so there is no second copy.
	 */
	import { settingsSave } from '#lib/stores/settings-save-live.svelte.ts';
	import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
	import { AUTO_COMPACT_CHOICES, autoCompactChoice, writeAutoCompact, type AutoCompactChoice } from '#lib/utils/compaction-setting.ts';

	const choices: { label: string; value: AutoCompactChoice }[] = [...AUTO_COMPACT_CHOICES.map((v) => ({ label: `${v}%`, value: v })), { label: 'Off', value: 'off' as const }];
	const current = $derived(autoCompactChoice(settingsStore.config));

	async function pick(choice: AutoCompactChoice) {
		await writeAutoCompact(choice, settingsStore.config, async (key, value) => {
			await settingsSave.change(key, value);

			return settingsSave.status !== 'failed';
		});
	}
</script>

<div class="flex flex-col gap-1.5" data-testid="auto-compact-picker">
	<span class="text-body-sm" id="auto-compact-label">Compact by itself at</span>

	<div aria-labelledby="auto-compact-label" class="grid grid-cols-4 gap-1 rounded-lg bg-muted p-1" role="radiogroup">
		{#each choices as choice (choice.value)}
			<button aria-checked={current === choice.value} class="min-h-11 rounded-md px-2 text-body-sm transition-colors {current === choice.value ? 'bg-background text-foreground ring-1 ring-border' : 'text-muted-foreground hover:text-foreground'}" data-testid="auto-compact-{choice.value}" onclick={() => pick(choice.value)} role="radio" type="button">{choice.label}</button>
		{/each}
	</div>

	{#if settingsSave.status === 'failed'}
		<p class="text-caption text-destructive" data-testid="auto-compact-failed">{settingsSave.message}</p>
	{/if}
</div>
