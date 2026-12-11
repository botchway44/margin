<script lang="ts">
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	import { AlertTriangle, TimerOff } from '@lucide/svelte';
	import ActionButton from '#lib/components/app/misc/ActionButton.svelte';
	import { ErrorDialogType } from '#lib/enums/index.ts';
	import { systemsAct } from '#lib/services/systems.service.ts';
	import { FAILING_REASON, FAILING_WORDS, isModelFailure } from '#lib/utils/model-health.ts';

	interface Props {
		open: boolean;
		type: ErrorDialogType;
		message: string;
		contextInfo?: { n_prompt_tokens: number; n_ctx: number };
		onOpenChange?: (open: boolean) => void;
	}

	let { contextInfo, message, onOpenChange, open = $bindable(), type }: Props = $props();

	const isTimeout = $derived(type === ErrorDialogType.TIMEOUT);
	// The model is alive but cannot answer ("Compute error"): a calm sentence and a Restart button, not a server error dump.
	const modelFailing = $derived(!isTimeout && !contextInfo && isModelFailure(message));
	let restarting = $state(false);
	let restartNote = $state('');

	async function restartModel() {
		restarting = true;
		restartNote = '';

		const error = await systemsAct('model', 'restart');

		restarting = false;

		if (error) restartNote = error;
		else handleOpenChange(false);
	}
	// The chat no longer fits in the model's window: say so, and offer a fresh chat.
	const tooLong = $derived(Boolean(contextInfo) && !isTimeout);
	const title = $derived(
		isTimeout ? 'TCP Timeout' : tooLong ? 'This chat is too long' : modelFailing ? FAILING_WORDS : 'Server Error'
	);
	const description = $derived(
		isTimeout
			? 'The request did not receive a response from the server before timing out.'
			: tooLong
				? 'It no longer fits in the memory window of the model. This chat stays saved. Start a new chat: your notes and opened folder carry over.'
				: modelFailing
					? FAILING_REASON
					: 'The server responded with an error message. Review the details below.'
	);
	const iconClass = $derived(isTimeout ? 'text-destructive' : 'text-amber-500');
	const badgeClass = $derived(
		isTimeout
			? 'border-destructive/40 bg-destructive/10 text-destructive'
			: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
	);

	function startNewChat() {
		handleOpenChange(false);
		window.location.hash = '#/';
	}

	function handleOpenChange(newOpen: boolean) {
		open = newOpen;
		onOpenChange?.(newOpen);
	}
</script>

<AlertDialog.Root onOpenChange={handleOpenChange} {open}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title class="flex items-center gap-2">
				{#if isTimeout}
					<TimerOff class={`size-icon-lg ${iconClass}`} />
				{:else}
					<AlertTriangle class={`size-icon-lg ${iconClass}`} />
				{/if}

				{title}
			</AlertDialog.Title>

			<AlertDialog.Description>
				{description}
			</AlertDialog.Description>
		</AlertDialog.Header>

		<div class={`rounded-lg border px-4 py-3 text-body-sm ${badgeClass}`}>
			{#if modelFailing}
				<p class="font-medium" data-testid="model-failing-message">Restart the chat model, then send your message again.</p>

				{#if restartNote}<p class="mt-1 text-caption" data-testid="model-restart-note">{restartNote}</p>{/if}
			{:else}
				<p class="font-medium">{message}</p>
			{/if}

			{#if contextInfo}
				<div class="mt-2 space-y-1 text-caption opacity-80">
					<p>
						<span class="font-medium">Prompt tokens:</span>

						{contextInfo.n_prompt_tokens.toLocaleString()}
					</p>

					{#if contextInfo.n_ctx}
						<p>
							<span class="font-medium">Context size:</span>

							{contextInfo.n_ctx.toLocaleString()}
						</p>
					{/if}
				</div>
			{/if}
		</div>

		<AlertDialog.Footer>
			{#if modelFailing}
				<AlertDialog.Cancel onclick={() => handleOpenChange(false)}>Close</AlertDialog.Cancel>

				<ActionButton busy={restarting} busyLabel="Restarting..." data-testid="model-restart" disabled={restarting} onclick={restartModel} verb="Restart" />
			{:else if tooLong}
				<AlertDialog.Cancel onclick={() => handleOpenChange(false)}>Close</AlertDialog.Cancel>

				<AlertDialog.Action onclick={startNewChat}>Start a new chat</AlertDialog.Action>
			{:else}
				<AlertDialog.Action onclick={() => handleOpenChange(false)}>Close</AlertDialog.Action>
			{/if}
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
