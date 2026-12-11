<script lang="ts">
	/**
	 * The permissions file could not be read: every tool is blocked and no change is written over it (that would erase every other connector's
	 * settings). Says so, and offers the one way out, "Start again", after a confirmation. The store keeps a copy of the damaged file.
	 */
	import DialogConfirmation from '#lib/components/app/dialogs/DialogConfirmation.svelte';
	import { Button } from '@ggml-org/llama-ui/ui/button';
	import { putPermissions } from '#lib/services/connector-permissions.service.ts';
	import { describeError } from '#lib/services/store-error.ts';
	import { connectorPermissions } from '#lib/stores/connector-permissions.svelte.ts';

	interface Props {
		/** the connector whose page this is (any id the store knows) */
		id: string;
		text: string;
		/** called after the store started the settings again */
		onreset: () => void;
	}

	let { id, onreset, text }: Props = $props();
	let confirming = $state(false);
	let busy = $state(false);
	let error = $state('');

	async function reset(): Promise<void> {
		confirming = false;
		busy = true;

		try {
			await putPermissions(id, { reset: true });
			void connectorPermissions.refresh();
			error = '';
			onreset();
		} catch (failure) {
			error = describeError(failure);
		} finally {
			busy = false;
		}
	}
</script>

<div class="flex flex-col gap-3 rounded-2xl bg-muted/40 p-4" data-testid="permissions-damaged" role="alert">
	<p class="text-body-sm text-destructive">{text}</p>

	<div>
		<Button class="max-md:min-h-11" data-testid="permissions-reset" disabled={busy} onclick={() => (confirming = true)} size="sm" variant="outline">Start again</Button>
	</div>

	{#if error}
		<p class="text-caption text-destructive" data-testid="permissions-reset-error">{error}</p>
	{/if}
</div>

<DialogConfirmation
	confirmText="Start again"
	description="Every connector's permission setting goes back to its default. A copy of the damaged file is kept."
	onCancel={() => (confirming = false)}
	onConfirm={() => void reset()}
	open={confirming}
	title="Start the permission settings again?"
	variant="destructive"
/>
