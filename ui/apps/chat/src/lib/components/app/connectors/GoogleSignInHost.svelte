<script lang="ts">
	/**
	 * The Google sign-in dialog, mounted ONCE in the app layout. Its state lives in the connectorEntries store, so the Connectors pages and a chat
	 * (the "Reconnect with Drive" card under a Google tool error) open the very same dialog, and only one exists.
	 */
	import SettingsChatGoogleConnectDialog from '#lib/components/app/settings/SettingsChat/SettingsChatGoogleConnectDialog.svelte';
	import { connectorEntries as store } from '#lib/stores/connector-entries.svelte.ts';

	const desktop = typeof window !== 'undefined' && Boolean(window.desktop?.google);

	// the dialog needs to know whether the client file is uploaded: read it when the dialog is asked for from a page that never loaded it (a chat)
	$effect(() => {
		if (store.connectOpen && store.client === null) void store.load();
	});
</script>

<SettingsChatGoogleConnectDialog bind:open={store.connectOpen} client={store.client} {desktop} onconnected={(email) => store.connected(email)} reconnect={store.reconnect} />
