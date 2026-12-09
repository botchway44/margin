<script lang="ts">
	/**
	 * The sign-in dialog, the confirm dialogs and the hidden client-file input that both Connectors pages share (the list and a connector's own page).
	 * What they do is in the connectorEntries store, so the same button cannot behave differently on the two pages.
	 */
	import * as Dialog from '@ggml-org/llama-ui/ui/dialog';
	import DialogConfirmation from '#lib/components/app/dialogs/DialogConfirmation.svelte';
	import SettingsChatGoogleConnectDialog from '#lib/components/app/settings/SettingsChat/SettingsChatGoogleConnectDialog.svelte';
	import { connectorEntries as store } from '#lib/stores/connector-entries.svelte.ts';
	import { GOOGLE_CLIENT_STEPS } from '#lib/utils/connector-text.ts';

	let { onremoved }: { onremoved?: () => void } = $props();

	const desktop = typeof window !== 'undefined' && Boolean(window.desktop?.google);
</script>

<Dialog.Root bind:open={store.stepsOpen}>
	<Dialog.Content data-testid="google-client-steps">
		<Dialog.Header>
			<Dialog.Title>How to get the Google client file</Dialog.Title>
		</Dialog.Header>

		<ol class="list-decimal space-y-1 pl-5 text-body-sm text-muted-foreground">
			{#each GOOGLE_CLIENT_STEPS as step (step)}
				<li>{step}</li>
			{/each}
		</ol>
	</Dialog.Content>
</Dialog.Root>

<input
	bind:this={store.fileInput}
	accept=".json,application/json"
	class="sr-only"
	data-testid="google-client-file"
	onchange={(event) => {
		void store.uploadClient(event.currentTarget.files?.[0]);
		event.currentTarget.value = '';
	}}
	tabindex="-1"
	type="file"
/>

<SettingsChatGoogleConnectDialog bind:open={store.connectOpen} client={store.client} {desktop} onconnected={(email) => store.connected(email)} reconnect={store.reconnect} />

<DialogConfirmation
	confirmText={store.confirm?.kind === 'remove-file' ? 'Remove file' : store.confirm?.kind === 'remove-server' ? 'Remove' : 'Disconnect'}
	description={store.confirm?.kind === 'remove-file'
		? 'Connected accounts will need the file again to sign in.'
		: store.confirm?.kind === 'remove-server'
			? 'The assistant will no longer use this server. Its saved address and key are deleted from this Mac. Nothing else changes.'
			: 'The assistant will no longer read this account. You can connect it again later.'}
	onCancel={() => (store.confirm = null)}
	onConfirm={async () => {
		const removing = store.confirm?.kind === 'remove-server';

		if ((await store.runConfirmed()) && removing) onremoved?.();
	}}
	open={store.confirm !== null}
	title={store.confirm?.kind === 'remove-file' ? 'Remove the Google client file?' : store.confirm?.kind === 'remove-server' ? `Remove ${store.confirm.name}?` : `Disconnect ${store.confirm?.id ?? ''}?`}
	variant="destructive"
/>
