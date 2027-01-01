<script lang="ts">
	/**
	 * Settings > Tools > This is my own Mac (board C-422, docs/plans/local-access.md): the switches that let the model's shell reach more of this Mac.
	 * A change is saved at once, like every setting here; the store reads it on the next command. Each switch is a label and ONE line, nothing expands.
	 * The warning stands above the group and says what the switches give up. Giving the model a FOLDER is a different thing (the folder card), said in the second line.
	 */
	import { Checkbox } from '@ggml-org/llama-ui/ui/checkbox';
	import { OWN_MAC_SWITCHES, OWN_MAC_TEXT } from '#lib/constants/index.ts';
	import { settingsStore } from '#lib/stores/settings/index.svelte.ts';
	import ComputerIcon from 'phosphor-svelte/lib/DesktopIcon';

	const isOn = (key: string): boolean => settingsStore.config[key] === true;
</script>

<section class="space-y-3 rounded-lg bg-muted/50 p-3" data-testid="own-mac">
	<div class="flex items-center gap-2">
		<ComputerIcon size={18} />

		<h3 class="text-body-sm font-medium">{OWN_MAC_TEXT.TITLE}</h3>
	</div>

	<p class="text-body-sm text-muted-foreground" data-testid="own-mac-intro">{OWN_MAC_TEXT.INTRO}</p>

	<p class="text-body-sm text-muted-foreground" data-testid="own-mac-warning">
		{OWN_MAC_TEXT.WARNING}
	</p>

	<p class="text-body-sm text-muted-foreground" data-testid="own-mac-files">{OWN_MAC_TEXT.FILES}</p>

	<div class="space-y-1">
		{#each OWN_MAC_SWITCHES as entry (entry.key)}
			<label
				class="flex min-h-11 items-start gap-3 rounded-md px-1 py-2 text-body-sm"
				data-testid="own-mac-row-{entry.key}"
			>
				<Checkbox
					checked={isOn(entry.key)}
					class="mt-0.5 shrink-0"
					data-testid="own-mac-{entry.key}"
					onCheckedChange={(on) => settingsStore.updateConfig(entry.key, on === true)}
				/>

				<span class="min-w-0 flex-1">
					<span class="block font-medium">{entry.label}</span>

					<span class="block text-muted-foreground">{entry.line}</span>
				</span>
			</label>
		{/each}
	</div>

	<p class="text-caption text-muted-foreground" data-testid="own-mac-restart">
		{OWN_MAC_TEXT.RESTART}
	</p>
</section>
