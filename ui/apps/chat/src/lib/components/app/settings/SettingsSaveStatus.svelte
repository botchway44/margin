<!--
	The one place a settings change says it was kept. "Saved" has a green check and goes away by itself; a failure
	has a red alert icon, says what failed and offers Retry (when sending it again can help). Colour AND shape.
	The parent decides where it sits (the dialog pins it to the top of the pane, the phone sheet to the bottom).
-->
<script lang="ts">
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { Check, CircleAlert, LoaderCircle } from '@lucide/svelte';
	import { settingsSave } from '#lib/stores/settings-save-live.svelte.ts';
	import { fade } from 'svelte/transition';

	interface Props {
		class?: string;
	}

	let { class: className = '' }: Props = $props();
</script>

<div aria-live="polite" class="pointer-events-none flex min-h-9 justify-end {className}" role="status">
	{#if settingsSave.status !== 'idle'}
		<div
			transition:fade={{ duration: 150 }}
			class="pointer-events-auto flex max-w-full items-center gap-2 rounded-full border bg-background px-3 py-1.5 text-body-sm {settingsSave.status === 'failed'
				? 'border-destructive/50 text-destructive'
				: 'border-border text-foreground'}"
			data-state={settingsSave.status}
			data-testid="settings-save-status"
		>
			{#if settingsSave.status === 'saving'}
				<LoaderCircle class="size-icon-sm shrink-0 text-muted-foreground motion-safe:animate-spin" />

				<span>Saving</span>
			{:else if settingsSave.status === 'saved'}
				<Check class="size-icon-sm shrink-0 text-emerald-600 dark:text-emerald-400" />

				<span>Saved</span>
			{:else}
				<CircleAlert class="size-icon-sm shrink-0" />

				<span class="min-w-0">{settingsSave.message}</span>

				{#if settingsSave.canRetry}
					<Button
						class="min-h-11 lg:min-h-8"
						data-testid="settings-save-retry"
						onclick={() => void settingsSave.retry()}
						size="sm"
						variant="outline"
					>
						Retry
					</Button>
				{:else}
					<Button
						class="min-h-11 lg:min-h-8"
						onclick={() => settingsSave.dismiss()}
						size="sm"
						variant="ghost"
					>
						Dismiss
					</Button>
				{/if}
			{/if}
		</div>
	{/if}
</div>
