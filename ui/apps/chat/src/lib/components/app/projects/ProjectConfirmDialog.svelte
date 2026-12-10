<script lang="ts">
	/**
	 * The one confirm dialog of the Projects pages: ONE question, what it does in plain words, then Cancel and the action. Taps are 44px tall on a touch screen.
	 * A refusal from the store is shown inside it, in the store's own words, so the person sees why and can cancel.
	 */
	import * as AlertDialog from '@ggml-org/llama-ui/ui/alert-dialog';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import type { Snippet } from 'svelte';

	interface Props {
		open: boolean;
		title: string;
		description: string;
		confirmText: string;
		destructive?: boolean;
		busy?: boolean;
		error?: string;
		testid: string;
		onConfirm: () => void;
		onCancel: () => void;
		children?: Snippet;
	}

	let { busy = false, children, confirmText, description, destructive = false, error = '', onCancel, onConfirm, open, testid, title }: Props = $props();
</script>

<AlertDialog.Root onOpenChange={(value) => !value && onCancel()} {open}>
	<AlertDialog.Content data-testid="{testid}-dialog">
		<AlertDialog.Header>
			<AlertDialog.Title>{title}</AlertDialog.Title>

			<AlertDialog.Description data-testid="{testid}-words">{description}</AlertDialog.Description>
		</AlertDialog.Header>

		{@render children?.()}

		{#if error}<p class="text-body-sm text-destructive" data-testid="{testid}-error" role="alert">{error}</p>{/if}

		<AlertDialog.Footer>
			<AlertDialog.Cancel class="max-lg:min-h-11" onclick={onCancel}>Cancel</AlertDialog.Cancel>

			<Button class="max-lg:min-h-11" data-testid="{testid}-confirm" disabled={busy} onclick={onConfirm} variant={destructive ? 'destructive' : 'default'}>{confirmText}</Button>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
