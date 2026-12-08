<script lang="ts">
	/**
	 * "The background service is older than this app": a question, not a failure, so it is a neutral card (never red).
	 * One line of title, one muted line, then Not now / Restart: beside the text on wide screens, below it (full width,
	 * touch size) on a phone. Not now closes it, so there is no separate close button.
	 */
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';

	interface Props {
		/** Only the desktop app can restart the service; elsewhere the person is shown how to do it by hand. */
		desktop: boolean;
		onDismiss: () => void;
		onRestart: () => void;
	}

	let { desktop, onDismiss, onRestart }: Props = $props();
</script>

<div
	class="flex w-full flex-col gap-3 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-(--elevation-surface) sm:flex-row sm:items-center sm:justify-between"
	data-testid="stale-toast"
>
	<div class="min-w-0 flex-1">
		<p class="text-body-sm font-medium" data-testid="stale-toast-title">Margin's service is older than this app</p>

		<p class="text-body-sm text-muted-foreground">
			{desktop ? 'Restarting takes a few seconds.' : 'Run ./run.sh in the Margin folder.'}
		</p>
	</div>

	<div class="flex shrink-0 gap-2 max-sm:[&>*]:flex-1">
		<Button class="min-h-11 lg:min-h-9" data-testid="stale-toast-later" onclick={onDismiss} variant="secondary">Not now</Button>

		{#if desktop}
			<ActionButton class="min-h-11 lg:min-h-9" data-testid="stale-toast-restart" onclick={onRestart} size="default" verb="Restart" />
		{/if}
	</div>
</div>
